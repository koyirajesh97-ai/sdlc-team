const path = /^\/api\/projects\/([\w-]{1,128})\/activity$/;

export function routeProjectActivity({ activity, tenant, pathname, method, searchParams }) {
  if (!activity || method !== 'GET') return null;
  const match = path.exec(pathname);
  if (!match) return null;

  const invalid = { status: 400, data: { error: 'Invalid project activity request.' } };
  const limit = searchParams?.get('limit');
  if (limit !== null && limit !== undefined && !/^[1-9][0-9]{0,2}$/.test(limit)) return invalid;
  try {
    const page = activity.list(tenant, match[1], {
      limit: limit == null ? undefined : Number(limit),
      cursor: searchParams?.get('cursor') ?? undefined,
    });
    if (!page) return { status: 404, data: { error: 'Project not found.' } };
    return { status: 200, data: page };
  } catch (error) {
    if (error instanceof TypeError) return invalid;
    throw error;
  }
}
