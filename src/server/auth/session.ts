import "server-only";

export async function accountSession(headers: Headers) {
  const cookies = headers.get("cookie");
  if (!cookies && !headers.has("authorization")) return null;
  const { auth } = await import("./auth");
  return (await auth()).api.getSession({ headers });
}
