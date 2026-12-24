import {
  createSymbolRegistry,
  equityProfile as sharedEquityProfile,
  observedEquityAsset,
  type SymbolAssetType,
  type SymbolProfile,
  type SymbolRegistry,
  type SymbolRegistryDocument,
} from "@marketpulse/contracts/symbol-registry";
import registryDocument from "../../../packages/schemas/symbol-registry-v1.json" with { type: "json" };

export {
  createSymbolRegistry,
  observedEquityAsset,
  type SymbolAssetType,
  type SymbolProfile,
  type SymbolRegistry,
  type SymbolRegistryDocument,
};

/** Default frontend symbol registry loaded from packages/schemas/symbol-registry-v1.json. */
export const DEFAULT_SYMBOL_REGISTRY: SymbolRegistry = createSymbolRegistry(registryDocument as SymbolRegistryDocument);

/** Registered symbols in registry order. */
export const REGISTERED_SYMBOLS: readonly SymbolProfile[] = DEFAULT_SYMBOL_REGISTRY.symbols;

/** Registered equity symbols in registry order. */
export const REGISTERED_EQUITY_SYMBOLS: readonly string[] = Object.freeze(
  REGISTERED_SYMBOLS.filter(item => item.assetType === "equity").map(item => item.symbol),
);

/** VN30 hot-basket equities in registry order; the VNINDEX index entry is excluded. */
export const HOT_BASKET_EQUITY_SYMBOLS: readonly string[] = Object.freeze(
  REGISTERED_SYMBOLS.filter(item => item.assetType === "equity" && item.hotBasket === true).map(item => item.symbol),
);

/** Look up an already-normalized upper-case symbol; unregistered symbols return null. */
export function symbolProfile(symbol: string, registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): SymbolProfile | null {
  return registry.profile(symbol);
}

/** Look up a registered equity symbol profile; returns null for indices or unregistered symbols. */
export function equityProfile(symbol: string, registry: SymbolRegistry = DEFAULT_SYMBOL_REGISTRY): SymbolProfile | null {
  return sharedEquityProfile(symbol, registry);
}
