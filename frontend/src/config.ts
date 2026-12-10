// Build-time configuration (Vite env). None of these values are secrets:
// they are public identifiers that end up in the browser bundle anyway.
export const config = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL as string,
  entraClientId: import.meta.env.VITE_ENTRA_CLIENT_ID as string,
  entraTenantId: import.meta.env.VITE_ENTRA_TENANT_ID as string,
  gaMeasurementId: (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined) ?? "",
};

export const apiScope = `api://${config.entraClientId}/access_as_user`;
