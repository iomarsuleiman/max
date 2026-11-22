export function constantTimeEqual(a: string, b: string): boolean {
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export function isValidServerSecret(secret: string): boolean {
  const expected = process.env.MAX_SERVER_SECRET;
  return !!expected && expected.length >= 32 && constantTimeEqual(secret, expected);
}
