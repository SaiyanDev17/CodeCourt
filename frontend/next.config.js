/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  // No rewrites: in production the frontend is served same-origin behind Caddy
  // (see docker-compose.deploy.yml / Caddyfile), which proxies /api/* and
  // /socket.io/* to the backend. Do NOT hardcode a backend IP here — the old
  // EC2 IP rewrite (32.192.188.66) broke every time the instance changed.
}

module.exports = nextConfig

