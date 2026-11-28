export const hashPayload = async (items: unknown): Promise<string> => {
  const data = new TextEncoder().encode(JSON.stringify(items));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Buffer.from(hash).toString("hex");
};
