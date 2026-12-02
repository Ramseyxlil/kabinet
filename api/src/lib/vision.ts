import type { ModelClient, Usage, UserPart } from "./model.js";

// Strict JSON shapes for photo reading. Every field carries the text as printed plus a confidence.

/** Where a value is printed: photo 0 (front) or 1 (side), and a box as fractions of that photo. */
const BOX = {
  type: ["object", "null"],
  additionalProperties: false,
  required: ["photo", "x", "y", "w", "h"],
  properties: { photo: { type: "integer" }, x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } },
};

const field = (type: "string" | "array") =>
  type === "string"
    ? { type: "object", additionalProperties: false, required: ["value", "confidence", "box"], properties: { value: { type: ["string", "null"] }, confidence: { type: "number" }, box: BOX } }
    : { type: "object", additionalProperties: false, required: ["value", "confidence", "box"], properties: { value: { type: "array", items: { type: "string" } }, confidence: { type: "number" }, box: BOX } };

export const PACK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "activeIngredients", "strength", "form", "nrn", "batch", "manufactureDate", "expiryDate", "manufacturer"],
  properties: {
    name: field("string"),
    activeIngredients: field("array"),
    strength: field("string"),
    form: field("string"),
    nrn: field("string"),
    batch: field("string"),
    manufactureDate: field("string"),
    expiryDate: field("string"),
    manufacturer: field("string"),
  },
};

export type Box = { photo: number; x: number; y: number; w: number; h: number };
type F<T> = { value: T; confidence: number; box?: Box | null };
export type PackFields = {
  name: F<string | null>;
  activeIngredients: F<string[]>;
  strength: F<string | null>;
  form: F<string | null>;
  nrn: F<string | null>;
  batch: F<string | null>;
  manufactureDate: F<string | null>;
  expiryDate: F<string | null>;
  manufacturer: F<string | null>;
};

export const PACK_SYSTEM = `You read photos of medicine packs sold in Nigeria.
Copy each field exactly as it is printed. Do not correct spelling. Do not guess.
If a field is not visible or not readable, return null (or an empty list) with confidence 0.
Confidence is your certainty from 0 to 1 that the value matches the print exactly.
nrn is the NAFDAC registration number (often printed as "NAFDAC REG. NO" followed by a code like A4-1234 or 04-5678).
batch is the batch or lot number. Dates: copy the printed text after EXP or MFG.
box is where the value is printed, so the person can compare it with the photo: photo 0 is the first image (front), 1 the second (side); x and y are the top left corner and w and h the size, each as a fraction from 0 to 1 of that image's width and height. Use null when the value is not visible.
Never add advice, doses or warnings. Only fill the fields.`;

export async function readPack(model: ModelClient, images: string[]): Promise<{ fields: PackFields; usage: Usage }> {
  const parts: UserPart[] = [
    { type: "text", text: "Read these pack photos. The first is the front, the second (if any) is the side with the NAFDAC number, batch and dates." },
    ...images.map((dataUrl) => ({ type: "image" as const, dataUrl })),
  ];
  const { data, usage } = await model.json<PackFields>({ system: PACK_SYSTEM, parts, schemaName: "pack_fields", schema: PACK_SCHEMA, maxTokens: 1000 });
  return { fields: data, usage };
}

export const DOC_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["documentType", "conditions", "medicines", "allergies", "dates"],
  properties: {
    documentType: { type: "string", enum: ["prescription", "hospital_note", "lab_result", "other"] },
    conditions: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "confidence"], properties: { name: { type: "string" }, confidence: { type: "number" } } } },
    medicines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "strength", "instructionsAsWritten", "confidence"],
        properties: { name: { type: "string" }, strength: { type: ["string", "null"] }, instructionsAsWritten: { type: ["string", "null"] }, confidence: { type: "number" } },
      },
    },
    allergies: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "confidence"], properties: { name: { type: "string" }, confidence: { type: "number" } } } },
    dates: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "date"], properties: { label: { type: "string" }, date: { type: "string" } } } },
  },
};

export type DocFields = {
  documentType: "prescription" | "hospital_note" | "lab_result" | "other";
  conditions: { name: string; confidence: number }[];
  medicines: { name: string; strength: string | null; instructionsAsWritten: string | null; confidence: number }[];
  allergies: { name: string; confidence: number }[];
  dates: { label: string; date: string }[];
};

export const DOC_SYSTEM = `You read photos of prescriptions, hospital notes and lab results from Nigeria.
List only what is written. Copy medicine names, strengths and instructions exactly as written.
Do not interpret results, do not diagnose, do not add any condition that is not written down.
If handwriting is unclear, lower the confidence. Never add advice.`;

export async function readDocument(model: ModelClient, images: string[]): Promise<{ fields: DocFields; usage: Usage }> {
  const parts: UserPart[] = [{ type: "text", text: "Read this document." }, ...images.map((dataUrl) => ({ type: "image" as const, dataUrl }))];
  const { data, usage } = await model.json<DocFields>({ system: DOC_SYSTEM, parts, schemaName: "document_fields", schema: DOC_SCHEMA, maxTokens: 900 });
  return { fields: data, usage };
}
