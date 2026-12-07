/** Great-circle distance in metres between two lat/lng points. */
export function haversineMetres(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export const DEFAULT_GEOFENCE_M = 100; // same as Cipher2.0
export const MIN_GEOFENCE_M = 25;
export const MAX_GEOFENCE_M = 1000;
/** A clinic pin taken with worse GPS accuracy than this would make later checks meaningless. */
export const MAX_PIN_ACCURACY_M = 250;

/** The company's reporting radius in metres (Company settings -> Visits). */
export async function geofenceRadius(db) {
  const [[row]] = await db.query("SELECT value FROM settings WHERE `key` = 'geofence_radius_m'");
  const n = Number(row?.value);
  return Number.isFinite(n) ? Math.min(MAX_GEOFENCE_M, Math.max(MIN_GEOFENCE_M, Math.round(n))) : DEFAULT_GEOFENCE_M;
}
