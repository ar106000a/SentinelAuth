import { API_URL } from "./quickstart-files";

/**
 * The first risk check, for the dashboard and the guide in docs-site. Run it as
 * it is printed when you change it.
 */
export const RISK_CURL = `
curl ${API_URL}/api/risk/checks \\
  -H "Authorization: Bearer $SENTINEL_SECRET_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "userId": "42",
    "deviceId": "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11",
    "ip": "81.2.69.142",
    "completed": true
  }'
`;
