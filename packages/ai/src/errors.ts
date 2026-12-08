export class AiRefusalError extends Error {
  override name = "AiRefusalError";
  constructor(
    readonly category: string | null,
    message = "The model declined the request",
  ) {
    super(message);
  }
}

/** The model answered, but not in the shape we asked for (cut off or failed validation). */
export class AiOutputError extends Error {
  override name = "AiOutputError";
}
