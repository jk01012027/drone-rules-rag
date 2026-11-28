// Embeddings: Supabase/gte-small (384 dims, 512-token window).
//
// Why this model? The deployed Supabase Edge Function can run gte-small *natively*
// (Supabase.ai.Session("gte-small")) with no external API key and no per-call cost.
// Query vectors and document vectors MUST come from the same model, so we run the
// identical ONNX model locally via transformers.js for indexing and evaluation.
// Trade-off: gte-small is small and English-only; a hosted model (Voyage, OpenAI,
// Cohere) or a bigger open model would retrieve better at the cost of an API key.
import { AutoTokenizer, pipeline, type FeatureExtractionPipeline, type PreTrainedTokenizer } from "@huggingface/transformers";

export const EMBED_MODEL = "Supabase/gte-small";
export const EMBED_DIMS = 384;
export const EMBED_MAX_TOKENS = 512;

let extractor: FeatureExtractionPipeline | null = null;
let tokenizer: PreTrainedTokenizer | null = null;

export async function getTokenizer() {
  tokenizer ??= await AutoTokenizer.from_pretrained(EMBED_MODEL);
  return tokenizer;
}

export async function countTokens(text: string): Promise<number> {
  const tok = await getTokenizer();
  return tok.encode(text).length;
}

export async function embed(texts: string[]): Promise<number[][]> {
  // Same settings Supabase uses server-side: mean pooling + L2 normalisation, so
  // cosine similarity == dot product.
  extractor ??= (await pipeline("feature-extraction", EMBED_MODEL, { dtype: "fp32" })) as FeatureExtractionPipeline;
  const out = await extractor(texts, { pooling: "mean", normalize: true });
  return out.tolist() as number[][];
}
