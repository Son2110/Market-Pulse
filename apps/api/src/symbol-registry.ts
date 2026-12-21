import { readFileSync } from "node:fs";
import {
  createSymbolRegistry,
  type SymbolAssetType,
  type SymbolProfile,
  type SymbolRegistry,
  type SymbolRegistryDocument,
} from "@marketpulse/contracts/symbol-registry";

export {
  createSymbolRegistry,
  type SymbolAssetType,
  type SymbolProfile,
  type SymbolRegistry,
  type SymbolRegistryDocument,
};

const registry = createSymbolRegistry(
  JSON.parse(readFileSync(new URL("../../../packages/schemas/symbol-registry-v1.json", import.meta.url), "utf8")) as SymbolRegistryDocument,
);

/** Default API symbol registry loaded from packages/schemas/symbol-registry-v1.json. */
export const DEFAULT_SYMBOL_REGISTRY: SymbolRegistry = registry;
/** Registered symbols in registry order. */
export const REGISTERED_SYMBOLS: readonly SymbolProfile[] = registry.symbols;
/** Look up an already-normalized upper-case symbol; unregistered symbols return null. */
export const symbolProfile = (symbol: string): SymbolProfile | null => registry.profile(symbol);
/** Look up a stored canonical asset ID. */
export const symbolProfileByAssetId = (assetId: string): SymbolProfile | null => registry.profileByAssetId(assetId);
