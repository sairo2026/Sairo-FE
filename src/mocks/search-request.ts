export async function mockSearchUrl(request: Request): Promise<URL> {
  const url = new URL(request.url);
  const { criteria, page, size } = (await request.json()) as {
    criteria: Record<string, string | number | boolean | undefined>;
    page: number;
    size: number;
  };
  for (const [name, value] of Object.entries({ ...criteria, page, size })) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  return url;
}
