export default async function handler(req, res) {
  const url = 'https://api.' + 'groq.com' + req.url;
  const headers = { ...req.headers };
  headers['host'] = 'api.' + 'groq.com';
  delete headers['x-forwarded-for'];
  delete headers['x-real-ip'];
  delete headers['x-vercel-ip-country'];

  const response = await fetch(url, {
    method: req.method,
    headers: headers,
    body: req.method !== 'GET' && req.method !== 'HEAD' ? req : undefined,
    duplex: 'half'
  });

  res.status(response.status);
  response.headers.forEach((v, k) => {
    if (k.toLowerCase() !== 'content-encoding') res.setHeader(k, v);
  });
  const buf = Buffer.from(await response.arrayBuffer());
  res.send(buf);
}
