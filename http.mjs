export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function assert(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}

export function jsonString(value, name, maximum, required = false) {
  assert(typeof value === 'string', `Проверьте поле «${name}».`);
  const result = value.trim();
  assert(result.length <= maximum && (!required || result.length > 0), `Проверьте поле «${name}».`);
  return result;
}

export function integer(value, name, min, max) {
  assert(Number.isSafeInteger(value) && value >= min && value <= max, `Проверьте поле «${name}».`);
  return value;
}

export async function readJson(request) {
  assert(/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''), 'Ожидается JSON.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 32_768) {
      request.resume();
      throw new HttpError(413, 'Слишком большой запрос.');
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Не удалось прочитать запрос.');
  }
  assert(data && typeof data === 'object' && !Array.isArray(data), 'Неверный формат запроса.');
  return data;
}

export function sendJson(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

export function limiter(limit, windowMs) {
  const buckets = new Map();
  let cleanupAt = 0;
  return key => {
    const time = Date.now();
    if (time >= cleanupAt) {
      for (const [id, entry] of buckets) if (entry.expires <= time) buckets.delete(id);
      cleanupAt = time + windowMs;
    }
    const current = buckets.get(key);
    if (!current || current.expires <= time) {
      if (buckets.size >= 10000) return false;
      buckets.set(key, { count: 1, expires: time + windowMs });
      return true;
    }
    current.count += 1;
    return current.count <= limit;
  };
}
