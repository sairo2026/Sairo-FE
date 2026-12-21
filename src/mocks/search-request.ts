export async function mockSearchUrl(request: Request): Promise<URL> {
  const url = new URL(request.url);
  const { criteria, page, size, cursor, edge } = (await request.json()) as {
    criteria: Record<string, string | number | boolean | undefined>;
    page?: number;
    size: number;
    cursor?: string;
    edge?: string;
  };
  for (const [name, value] of Object.entries({ ...criteria, page, size, cursor, edge })) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  return url;
}
