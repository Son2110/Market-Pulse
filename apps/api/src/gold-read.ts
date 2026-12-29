import { Router } from "express";
import type { Db } from "mongodb";
import { goldReadResponse, parseGoldHistoryQuery, parseGoldLatestQuery, validateGoldReadAsset, type GoldHistoryQuery, type GoldReadQuery, type GoldReadResponse } from "./gold-read-contract.js";
import { goldHistoryPipeline, isGoldReadRepository, MongoGoldReadRepository, type GoldReadRepository } from "./modules/gold/gold-repository.js";
import { handleReadyRead, setNoStore } from "./platform/http/no-store-handler.js";

export { goldHistoryPipeline };

export interface GoldReader {
  latest(query: GoldReadQuery): Promise<GoldReadResponse>;
  history(query: GoldHistoryQuery): Promise<GoldReadResponse | null>;
}

/** Domain read service for synthetic gold quotes backed by a GoldReadRepository port. */
export class GoldReadService implements GoldReader {
  private readonly repository: GoldReadRepository;
  constructor(source: Db | GoldReadRepository) {
    this.repository = isGoldReadRepository(source) ? source : new MongoGoldReadRepository(source);
  }
  async history(query: GoldHistoryQuery) {
    const asset = await this.repository.findAssetById(query.assetId);
    if (!asset) return null;
    validateGoldReadAsset(asset, query.assetId);
    const page = await this.repository.queryHistoryPage(query);
    return goldReadResponse(query, page.rows, page.total, [asset], query);
  }
  async latest(query: GoldReadQuery) {
    const page = await this.repository.queryLatestPage(query);
    const ids = page.rows.map(row => row.assetId as string);
    const assets = ids.length ? await this.repository.findAssetsByIds(ids, query.limit) : [];
    return goldReadResponse(query, page.rows, page.total, assets);
  }
}

export function createGoldReadRouter(reader: GoldReader, isReady: () => boolean = () => true) {
  const router = Router();
  router.use(setNoStore);
  router.get("/latest", async (request, response) => {
    const query = parseGoldLatestQuery(request.originalUrl);
    if (!query) { response.status(400).json({ error: "invalid_query" }); return; }
    await handleReadyRead(response, {
      isReady,
      read: () => reader.latest(query),
      unavailableError: "gold_latest_unavailable",
    });
  });
  router.get("/history", async (request, response) => {
    const query = parseGoldHistoryQuery(request.originalUrl);
    if (!query) { response.status(400).json({ error: "invalid_query" }); return; }
    await handleReadyRead(response, {
      isReady,
      read: () => reader.history(query),
      notFoundError: "product_not_found",
      unavailableError: "gold_history_unavailable",
    });
  });
  return router;
}
