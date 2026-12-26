import type { Document } from "mongodb";

function mapBsonType(value: unknown): unknown {
  const expand = (entry: unknown) => (entry === "integer" ? ["int", "long", "double"] : [entry]);
  if (Array.isArray(value)) return [...new Set(value.flatMap(expand))];
  return value === "integer" ? ["int", "long", "double"] : value;
}

/**
 * Translates a JSON Schema subset into MongoDB's `$jsonSchema` validator dialect.
 * Pass `defs` to resolve nested `$ref` entries; `if`/`then`/`else` clauses are lowered to `anyOf`/`allOf`/`not`.
 */
export function toMongoJsonSchema(input: Document, defs?: Document): Document {
  if (defs && typeof input.$ref === "string") {
    const key = input.$ref.split("/").at(-1);
    if (!key || !defs[key]) throw new Error(`Unresolved JSON schema reference: ${input.$ref}`);
    return toMongoJsonSchema(defs[key] as Document, defs);
  }
  const output: Document = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "format") continue;
    if (key === "type") output.bsonType = mapBsonType(value);
    else if (key === "const") output.enum = [value];
    else if (key === "properties") {
      output.properties = Object.fromEntries(
        Object.entries(value as Document).map(([name, property]) => [name, toMongoJsonSchema(property as Document, defs)]),
      );
    } else if (key === "allOf") {
      output.allOf = (value as Document[]).map((clause) => (clause.if ? {
        anyOf: [
          { allOf: [toMongoJsonSchema(clause.if as Document, defs), toMongoJsonSchema(clause.then as Document, defs)] },
          { allOf: [{ not: toMongoJsonSchema(clause.if as Document, defs) }, toMongoJsonSchema(clause.else as Document, defs)] },
        ],
      } : toMongoJsonSchema(clause, defs)));
    } else if (key === "anyOf" || key === "oneOf") {
      output[key] = (value as Document[]).map((branch) => toMongoJsonSchema(branch, defs));
    } else if (key === "items") {
      output.items = toMongoJsonSchema(value as Document, defs);
    } else {
      output[key] = value;
    }
  }
  return output;
}
