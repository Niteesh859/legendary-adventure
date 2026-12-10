/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Builders for API Gateway HTTP API (payload v2.0) events and a small
 * response parser, for calling backend/src/handlers/api.handler.ts `handler`.
 */
export const IDS = {
  USER: "10000000-0000-4000-8000-000000000001",
  ORG: "20000000-0000-4000-8000-000000000002",
  OTHER_USER: "10000000-0000-4000-8000-000000000003",
  OTHER_ORG: "20000000-0000-4000-8000-000000000004",
  PROJECT: "30000000-0000-4000-8000-000000000005",
  ASSET: "40000000-0000-4000-8000-000000000006",
  JOB: "50000000-0000-4000-8000-000000000007",
  VOICE: "60000000-0000-4000-8000-000000000008",
  MODEL: "70000000-0000-4000-8000-000000000009",
} as const;

export const BASE_CLAIMS = {
  sub: "local-owner",
  token_use: "access",
  client_id: "film-local",
  scope: "film-assets/access",
  iss: "http://127.0.0.1:5001",
  exp: 1796817900,
};

export const BASE_ENV = {
  COGNITO_ISSUER: "http://127.0.0.1:5001",
  COGNITO_CLIENT_ID: "film-local",
};

export type EventOptions = {
  method?: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  /** Claims object; `null` removes the whole requestContext.authorizer block. */
  claims?: Record<string, unknown> | null;
};

export function apiEvent({
  method = "GET",
  path,
  query,
  headers = {},
  body,
  claims = BASE_CLAIMS,
}: EventOptions) {
  const rawQueryString = query ? new URLSearchParams(query).toString() : "";
  const hasBody = body !== undefined;
  const requestContext: Record<string, unknown> = {
    accountId: "123456789012",
    apiId: "local",
    domainName: "localhost",
    domainPrefix: "localhost",
    http: {
      method,
      path,
      protocol: "HTTP/1.1",
      sourceIp: "127.0.0.1",
      userAgent: "vitest",
    },
    requestId: "gw-request",
    routeKey: "$default",
    stage: "$default",
    time: "09/Dec/2026:00:00:00 +0000",
    timeEpoch: 1796774400000,
  };
  if (claims !== null)
    requestContext.authorizer = { jwt: { claims, scopes: null } };
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString,
    headers: {
      host: "localhost",
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    queryStringParameters: query,
    requestContext,
    body: hasBody
      ? typeof body === "string"
        ? body
        : JSON.stringify(body)
      : undefined,
    isBase64Encoded: false,
  };
}

export const lambdaContext = {
  functionName: "unit-test",
  awsRequestId: "unit-test",
  getRemainingTimeInMillis: () => 30_000,
  callbackWaitsForEmptyEventLoop: true,
};

export type ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: any;
  raw: any;
};

/** Normalise the serverless-express result. JSON bodies are parsed. */
export function parseResponse(raw: any): ApiResponse {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw?.headers ?? {}))
    headers[k.toLowerCase()] = String(v);
  for (const [k, v] of Object.entries(raw?.multiValueHeaders ?? {}))
    headers[k.toLowerCase()] = String((v as unknown[])[0]);
  let body: any = raw?.body;
  if (raw?.isBase64Encoded && typeof body === "string")
    body = Buffer.from(body, "base64").toString("utf8");
  try {
    body = body === undefined || body === "" ? body : JSON.parse(body);
  } catch {
    /* keep text */
  }
  return { status: raw?.statusCode, headers, body, raw };
}
