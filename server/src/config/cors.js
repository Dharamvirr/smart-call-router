/**
 * Resolves allowed CORS origin(s) from CORS_ORIGIN, defaulting to local Vite & Docker Nginx ports.
 * Supports a single origin, '*' wildcard, or a comma-separated list of origins.
 */
export function getCorsOrigin() {
  const allowedOrigins = (
    process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:8080'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins;
}
