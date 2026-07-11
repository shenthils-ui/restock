// Server-build engine: every API call goes over one small RPC endpoint to
// the Express + better-sqlite3 backend.

export class ServerUnreachableError extends Error {
  constructor() {
    super("Can't reach the Restock server");
    this.isNetwork = true;
  }
}

export async function rpc(method, args = {}) {
  let res;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args }),
    });
  } catch {
    throw new ServerUnreachableError();
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new ServerUnreachableError();
  }
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
  return data.result;
}
