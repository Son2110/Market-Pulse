import { createClient, type RedisClientType } from "redis";
import type { AlertEngine } from "./alert-engine.js";
import type { TimeSeriesTickRepository } from "./timeseries-store.js";
import {
  REALTIME_ALERTS_CHANNEL,
  REALTIME_STREAM_GROUP,
  REALTIME_STREAM_KEY,
  REALTIME_STREAM_MAXLEN,
  REALTIME_TICKS_CHANNEL,
  type PublicAlertEvent,
  type RealtimeTick,
  type TickFeedPort,
} from "./types.js";

export interface StreamPipelineOptions {
  redisUrl: string;
  feed: TickFeedPort;
  timeSeries: TimeSeriesTickRepository;
  alertEngine: AlertEngine;
  tickIntervalMs?: number;
  batchFlushMs?: number;
  batchMaxSize?: number;
  streamKey?: string;
  groupName?: string;
  consumerName?: string;
  ticksChannel?: string;
  alertsChannel?: string;
  onTickProcessed?: (count: number) => void;
  onAlertTriggered?: (count: number) => void;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Event-driven backbone combining Redis Streams (durable consumer group ingestion,
 * micro-batch MongoDB Time Series persistence, and alert evaluation) with Redis Pub/Sub
 * (sub-ms stateless fan-out to WebSocket gateways).
 */
export class RealtimeStreamPipeline {
  private readonly streamKey: string;
  private readonly groupName: string;
  private readonly consumerName: string;
  private readonly ticksChannel: string;
  private readonly alertsChannel: string;
  private readonly tickIntervalMs: number;
  private readonly batchFlushMs: number;
  private readonly batchMaxSize: number;

  private producerClient: RedisClientType | undefined;
  private consumerClient: RedisClientType | undefined;
  private stopController = new AbortController();
  private stopping = false;
  private running = false;
  private producerLoop: Promise<void> | undefined;
  private consumerLoop: Promise<void> | undefined;
  private pendingTicks: RealtimeTick[] = [];
  private lastFlushMs = 0;

  constructor(private readonly options: StreamPipelineOptions) {
    this.streamKey = options.streamKey ?? REALTIME_STREAM_KEY;
    this.groupName = options.groupName ?? REALTIME_STREAM_GROUP;
    this.consumerName = options.consumerName ?? `worker-${process.pid}`;
    this.ticksChannel = options.ticksChannel ?? REALTIME_TICKS_CHANNEL;
    this.alertsChannel = options.alertsChannel ?? REALTIME_ALERTS_CHANNEL;
    this.tickIntervalMs = options.tickIntervalMs ?? 1000;
    this.batchFlushMs = options.batchFlushMs ?? 300;
    this.batchMaxSize = options.batchMaxSize ?? 100;
  }

  public isRunning(): boolean {
    return this.running && !this.stopping;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.stopping = false;
    this.stopController = new AbortController();

    this.producerClient = createClient({ url: this.options.redisUrl });
    this.consumerClient = createClient({ url: this.options.redisUrl });
    this.producerClient.on("error", () => undefined);
    this.consumerClient.on("error", () => undefined);

    await Promise.all([this.producerClient.connect(), this.consumerClient.connect()]);

    try {
      await this.consumerClient.xGroupCreate(this.streamKey, this.groupName, "$", { MKSTREAM: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (!msg.includes("BUSYGROUP")) throw error;
    }

    this.lastFlushMs = Date.now();
    this.running = true;
    this.producerLoop = this.runProducer();
    this.consumerLoop = this.runConsumer();
  }

  private async runProducer(): Promise<void> {
    while (!this.stopping) {
      try {
        const batch = this.options.feed.nextBatch();
        const client = this.producerClient;
        if (client?.isReady) {
          for (const tick of batch) {
            await client.xAdd(
              this.streamKey,
              "*",
              { payload: JSON.stringify(tick) },
              { TRIM: { strategy: "MAXLEN", strategyModifier: "~", threshold: REALTIME_STREAM_MAXLEN } },
            );
          }
        }
      } catch {
        // Resilient loop: skip transient Redis outages and retry on next interval.
      }
      await pause(this.tickIntervalMs, this.stopController.signal);
    }
  }

  private async flushTicks(): Promise<void> {
    if (this.pendingTicks.length === 0) return;
    const toWrite = this.pendingTicks.splice(0, this.pendingTicks.length);
    this.lastFlushMs = Date.now();
    try {
      await this.options.timeSeries.insertBatch(toWrite);
    } catch {
      // Drop failed batch rather than OOMing the worker process under sustained Mongo outage.
    }
  }

  private async publishAlert(alert: PublicAlertEvent): Promise<void> {
    if (!this.producerClient?.isReady) return;
    try {
      await this.producerClient.publish(this.alertsChannel, JSON.stringify(alert));
    } catch {
      // Pub/Sub fan-out is best-effort; alert event is already persisted in MongoDB.
    }
  }

  private async publishTick(tick: RealtimeTick): Promise<void> {
    if (!this.producerClient?.isReady) return;
    try {
      await this.producerClient.publish(this.ticksChannel, JSON.stringify(tick));
    } catch {
      // Pub/Sub fan-out is best-effort; tick is already durable in stream & time-series store.
    }
  }

  private async runConsumer(): Promise<void> {
    while (!this.stopping) {
      try {
        const client = this.consumerClient;
        if (!client?.isReady) {
          await pause(200, this.stopController.signal);
          continue;
        }
        const reply = await client.xReadGroup(
          this.groupName,
          this.consumerName,
          { key: this.streamKey, id: ">" },
          { COUNT: this.batchMaxSize, BLOCK: 200 },
        );
        const ackIds: string[] = [];
        if (reply) {
          for (const stream of reply) {
            for (const entry of stream.messages) {
              ackIds.push(entry.id);
              const raw = entry.message.payload;
              if (typeof raw !== "string") continue;
              let tick: RealtimeTick;
              try {
                tick = JSON.parse(raw) as RealtimeTick;
              } catch {
                continue;
              }
              this.pendingTicks.push(tick);
              this.options.onTickProcessed?.(1);
              await this.publishTick(tick);
              try {
                const alerts = await this.options.alertEngine.evaluateTick(tick);
                if (alerts.length > 0) {
                  this.options.onAlertTriggered?.(alerts.length);
                  for (const alert of alerts) await this.publishAlert(alert);
                }
              } catch {
                // Keep batch flush and xAck progressing during transient alert-store failures.
              }
            }
          }
        }
        if (this.pendingTicks.length >= this.batchMaxSize || Date.now() - this.lastFlushMs >= this.batchFlushMs) {
          await this.flushTicks();
        }
        if (ackIds.length > 0) {
          await client.xAck(this.streamKey, this.groupName, ackIds);
        }
      } catch {
        await pause(200, this.stopController.signal);
      }
    }
    await this.flushTicks();
  }

  async stop(): Promise<void> {
    if (!this.running && !this.producerClient && !this.consumerClient) return;
    this.stopping = true;
    this.running = false;
    this.stopController.abort();
    await Promise.allSettled([
      this.producerLoop ?? Promise.resolve(),
      this.consumerLoop ?? Promise.resolve(),
    ]);
    await this.flushTicks();
    await Promise.allSettled([
      this.producerClient?.isOpen ? this.producerClient.quit().catch(() => this.producerClient?.destroy()) : Promise.resolve(),
      this.consumerClient?.isOpen ? this.consumerClient.quit().catch(() => this.consumerClient?.destroy()) : Promise.resolve(),
    ]);
    this.producerClient = undefined;
    this.consumerClient = undefined;
  }
}
