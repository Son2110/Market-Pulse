import type { Db, Document } from "mongodb";
import { goldAssetReadProjection, goldQuoteReadProjection, type GoldHistoryQuery, type GoldReadQuery } from "../../gold-read-contract.js";

export interface GoldPageResult {
  rows: Document[];
  total: number;
}

/** Port abstracting read-only persistence queries for synthetic gold assets and quotes. */
export interface GoldReadRepository {
  findAssetById(assetId: string): Promise<Document | null>;
  findAssetsByIds(assetIds: readonly string[], limit: number): Promise<Document[]>;
  queryHistoryPage(query: GoldHistoryQuery): Promise<GoldPageResult>;
  queryLatestPage(query: GoldReadQuery): Promise<GoldPageResult>;
}

export function isGoldReadRepository(source: Db | GoldReadRepository): source is GoldReadRepository {
  return (
    typeof source === "object"
    && source !== null
    && "findAssetById" in source
    && "findAssetsByIds" in source
    && "queryHistoryPage" in source
    && "queryLatestPage" in source
  );
}

export function goldHistoryPipeline(query: GoldHistoryQuery): Document[] {
  return [
    { $match: { assetId: query.assetId, "record.time.referenceDate": { $gte: query.from, $lte: query.to } } },
    {
      $facet: {
        rows: [
          { $set: { readOrder: { $ifNull: ["$record.time.sourceAsOf", "$record.time.collectedAt"] } } },
          { $sort: { readOrder: 1, _id: 1 } },
          { $skip: query.offset },
          { $limit: query.limit },
          { $project: goldQuoteReadProjection },
        ],
        total: [{ $count: "count" }],
      },
    },
  ];
}

/** MongoDB adapter implementing GoldReadRepository with bounded $facet aggregations and projections. */
export class MongoGoldReadRepository implements GoldReadRepository {
  constructor(private readonly db: Db) {}

  private async page(collection: string, pipeline: Document[]): Promise<GoldPageResult> {
    const result = await this.db.collection(collection)
      .aggregate<{ rows: Document[]; total: { count: number }[] }>(pipeline, { maxTimeMS: 1000, allowDiskUse: false })
      .next();
    if (!result) throw new Error("gold_missing_facet");
    return { rows: result.rows, total: result.total[0]?.count ?? 0 };
  }

  async findAssetById(assetId: string): Promise<Document | null> {
    return this.db.collection<Document & { _id: string }>("gold_assets")
      .findOne({ _id: assetId }, { projection: goldAssetReadProjection, maxTimeMS: 1000 });
  }

  async findAssetsByIds(assetIds: readonly string[], limit: number): Promise<Document[]> {
    if (assetIds.length === 0) return [];
    return this.db.collection<Document & { _id: string }>("gold_assets")
      .find({ _id: { $in: [...assetIds] } }, { projection: goldAssetReadProjection, maxTimeMS: 1000 })
      .limit(limit)
      .toArray();
  }

  async queryHistoryPage(query: GoldHistoryQuery): Promise<GoldPageResult> {
    return this.page("gold_quote_snapshots", goldHistoryPipeline(query));
  }

  async queryLatestPage(query: GoldReadQuery): Promise<GoldPageResult> {
    const match: Document = {};
    for (const key of ["provider", "product", "region"] as const) {
      if (query[key] !== undefined) match[`record.${key}`] = query[key];
    }
    return this.page("gold_quotes_latest", [
      { $match: match },
      {
        $facet: {
          rows: [{ $sort: { _id: 1 } }, { $skip: query.offset }, { $limit: query.limit }, { $project: goldQuoteReadProjection }],
          total: [{ $count: "count" }],
        },
      },
    ]);
  }
}
