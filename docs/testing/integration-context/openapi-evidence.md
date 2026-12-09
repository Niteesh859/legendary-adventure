# Versioned OpenAPI contract

This is the working-tree generated contract. The runnable API and global gateway behavior can differ from advertised errors. The master identifies material discrepancies.

## OpenAPI response-status index

The complete schemas follow. The common declared statuses refer to the versioned contract. Actual runtime or gateway outcomes are described in the master.

| Route | Declared HTTP responses |
|---|---|
| `GET /health` | 200 |
| `GET /v1/me` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/assets/{assetId}/url` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/credits/balance` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/projects` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/projects` | 201, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/projects/{projectId}` | 200, 400, 401, 403, 404, 409, 503 |
| `DELETE /v1/orgs/{orgId}/projects/{projectId}` | 204, 400, 401, 403, 404, 409, 503 |
| `PATCH /v1/orgs/{orgId}/projects/{projectId}` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/recycle-bin/projects` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/projects/{projectId}/restore` | 204, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/projects/{projectId}/purge` | 202, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/assets` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/assets/{assetId}` | 200, 400, 401, 403, 404, 409, 503 |
| `DELETE /v1/orgs/{orgId}/assets/{assetId}` | 204, 400, 401, 403, 404, 409, 503 |
| `PATCH /v1/orgs/{orgId}/assets/{assetId}` | 200, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/recycle-bin/assets` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/assets/{assetId}/restore` | 204, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/assets/{assetId}/purge` | 202, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/jobs` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/jobs` | 202, 400, 401, 403, 404, 409, 503 |
| `GET /v1/orgs/{orgId}/jobs/{jobId}` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/projects/{projectId}/archive` | 204, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/projects/{projectId}/unarchive` | 204, 400, 401, 403, 404, 409, 503 |
| `PATCH /v1/admin/accounts/{kind}/{id}` | 204, 400, 401, 403, 404, 409, 503 |
| `POST /v1/orgs/{orgId}/estimates` | 200, 400, 401, 403, 404, 409, 503 |
| `POST /v1/admin/orgs/{orgId}/credits/grants` | 200, 400, 401, 403, 404, 409, 503 |

### `docs/openapi.yaml`

Source lines 1–5250.

````yaml
openapi: 3.1.0
info:
  title: Film Assets API
  version: 0.1.0
components:
  securitySchemes:
    accessToken:
      type: http
      scheme: bearer
      bearerFormat: JWT
  schemas: {}
  parameters: {}
paths:
  /health:
    get:
      operationId: getHealth
      responses:
        "200":
          description: Process is live
          content:
            application/json:
              schema:
                type: object
                properties:
                  status:
                    type: string
                    enum:
                      - ok
                required:
                  - status
  /v1/me:
    get:
      operationId: getProfile
      security:
        - accessToken: []
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  org_id:
                    type: string
                    format: uuid
                required:
                  - id
                  - org_id
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs:
    get:
      operationId: listOrganizations
      security:
        - accessToken: []
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        name:
                          type: string
                        role:
                          type: string
                      required:
                        - id
                        - name
                        - role
                required:
                  - items
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/assets/{assetId}/url:
    get:
      operationId: signOriginalWav
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  url:
                    type: string
                    format: uri
                  expires_at:
                    type: string
                    format: date-time
                required:
                  - url
                  - expires_at
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/credits/balance:
    get:
      operationId: creditBalance
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  available:
                    type: string
                    pattern: ^\d+$
                  reserved:
                    type: string
                    pattern: ^\d+$
                required:
                  - available
                  - reserved
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects:
    get:
      operationId: list_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 30
          required: false
          name: limit
          in: query
        - schema:
            type: string
            format: uuid
          required: false
          name: cursor
          in: query
        - schema:
            anyOf:
              - type: string
                format: uuid
              - type: string
                enum:
                  - unfiled
          required: false
          name: project_id
          in: query
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        name:
                          type: string
                        status:
                          type: string
                          enum:
                            - ACTIVE
                            - ARCHIVED
                            - TRASHED
                            - PURGE_PENDING
                        created_at:
                          type: string
                          format: date-time
                        trashed_at:
                          type:
                            - string
                            - "null"
                          format: date-time
                        purge_after:
                          type:
                            - string
                            - "null"
                          format: date-time
                      required:
                        - id
                        - name
                        - status
                        - created_at
                        - trashed_at
                        - purge_after
                  next_cursor:
                    type:
                      - string
                      - "null"
                    format: uuid
                required:
                  - items
                  - next_cursor
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    post:
      operationId: createProject
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                name:
                  type: string
                  minLength: 1
                  maxLength: 200
              required:
                - name
              additionalProperties: false
      responses:
        "201":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  name:
                    type: string
                  status:
                    type: string
                    enum:
                      - ACTIVE
                      - ARCHIVED
                      - TRASHED
                      - PURGE_PENDING
                  created_at:
                    type: string
                    format: date-time
                  trashed_at:
                    type:
                      - string
                      - "null"
                    format: date-time
                  purge_after:
                    type:
                      - string
                      - "null"
                    format: date-time
                required:
                  - id
                  - name
                  - status
                  - created_at
                  - trashed_at
                  - purge_after
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects/{projectId}:
    get:
      operationId: get_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  name:
                    type: string
                  status:
                    type: string
                    enum:
                      - ACTIVE
                      - ARCHIVED
                      - TRASHED
                      - PURGE_PENDING
                  created_at:
                    type: string
                    format: date-time
                  trashed_at:
                    type:
                      - string
                      - "null"
                    format: date-time
                  purge_after:
                    type:
                      - string
                      - "null"
                    format: date-time
                required:
                  - id
                  - name
                  - status
                  - created_at
                  - trashed_at
                  - purge_after
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    delete:
      operationId: trash_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    patch:
      operationId: renameProject
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                name:
                  type: string
                  minLength: 1
                  maxLength: 200
              required:
                - name
              additionalProperties: false
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  name:
                    type: string
                  status:
                    type: string
                    enum:
                      - ACTIVE
                      - ARCHIVED
                      - TRASHED
                      - PURGE_PENDING
                  created_at:
                    type: string
                    format: date-time
                  trashed_at:
                    type:
                      - string
                      - "null"
                    format: date-time
                  purge_after:
                    type:
                      - string
                      - "null"
                    format: date-time
                required:
                  - id
                  - name
                  - status
                  - created_at
                  - trashed_at
                  - purge_after
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/recycle-bin/projects:
    get:
      operationId: listTrashed_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 30
          required: false
          name: limit
          in: query
        - schema:
            type: string
            format: uuid
          required: false
          name: cursor
          in: query
        - schema:
            anyOf:
              - type: string
                format: uuid
              - type: string
                enum:
                  - unfiled
          required: false
          name: project_id
          in: query
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        name:
                          type: string
                        status:
                          type: string
                          enum:
                            - ACTIVE
                            - ARCHIVED
                            - TRASHED
                            - PURGE_PENDING
                        created_at:
                          type: string
                          format: date-time
                        trashed_at:
                          type:
                            - string
                            - "null"
                          format: date-time
                        purge_after:
                          type:
                            - string
                            - "null"
                          format: date-time
                      required:
                        - id
                        - name
                        - status
                        - created_at
                        - trashed_at
                        - purge_after
                  next_cursor:
                    type:
                      - string
                      - "null"
                    format: uuid
                required:
                  - items
                  - next_cursor
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects/{projectId}/restore:
    post:
      operationId: restore_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects/{projectId}/purge:
    post:
      operationId: purge_projects
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "202":
          description: Durable purge requested
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/assets:
    get:
      operationId: list_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 30
          required: false
          name: limit
          in: query
        - schema:
            type: string
            format: uuid
          required: false
          name: cursor
          in: query
        - schema:
            anyOf:
              - type: string
                format: uuid
              - type: string
                enum:
                  - unfiled
          required: false
          name: project_id
          in: query
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        job_id:
                          type: string
                          format: uuid
                        project_id:
                          type:
                            - string
                            - "null"
                          format: uuid
                        title:
                          type:
                            - string
                            - "null"
                        media_type:
                          type: string
                        bytes:
                          type: string
                          pattern: ^\d+$
                        duration_ms:
                          type: string
                          pattern: ^\d+$
                        status:
                          type: string
                          enum:
                            - ACTIVE
                            - TRASHED
                            - PURGE_PENDING
                        created_at:
                          type: string
                          format: date-time
                        trashed_at:
                          type:
                            - string
                            - "null"
                          format: date-time
                        purge_after:
                          type:
                            - string
                            - "null"
                          format: date-time
                      required:
                        - id
                        - job_id
                        - project_id
                        - title
                        - media_type
                        - bytes
                        - duration_ms
                        - status
                        - created_at
                        - trashed_at
                        - purge_after
                  next_cursor:
                    type:
                      - string
                      - "null"
                    format: uuid
                required:
                  - items
                  - next_cursor
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/assets/{assetId}:
    get:
      operationId: get_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  job_id:
                    type: string
                    format: uuid
                  project_id:
                    type:
                      - string
                      - "null"
                    format: uuid
                  title:
                    type:
                      - string
                      - "null"
                  media_type:
                    type: string
                  bytes:
                    type: string
                    pattern: ^\d+$
                  duration_ms:
                    type: string
                    pattern: ^\d+$
                  status:
                    type: string
                    enum:
                      - ACTIVE
                      - TRASHED
                      - PURGE_PENDING
                  created_at:
                    type: string
                    format: date-time
                  trashed_at:
                    type:
                      - string
                      - "null"
                    format: date-time
                  purge_after:
                    type:
                      - string
                      - "null"
                    format: date-time
                required:
                  - id
                  - job_id
                  - project_id
                  - title
                  - media_type
                  - bytes
                  - duration_ms
                  - status
                  - created_at
                  - trashed_at
                  - purge_after
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    delete:
      operationId: trash_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    patch:
      operationId: renameAsset
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                title:
                  type: string
                  minLength: 1
                  maxLength: 200
              required:
                - title
              additionalProperties: false
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  job_id:
                    type: string
                    format: uuid
                  project_id:
                    type:
                      - string
                      - "null"
                    format: uuid
                  title:
                    type:
                      - string
                      - "null"
                  media_type:
                    type: string
                  bytes:
                    type: string
                    pattern: ^\d+$
                  duration_ms:
                    type: string
                    pattern: ^\d+$
                  status:
                    type: string
                    enum:
                      - ACTIVE
                      - TRASHED
                      - PURGE_PENDING
                  created_at:
                    type: string
                    format: date-time
                  trashed_at:
                    type:
                      - string
                      - "null"
                    format: date-time
                  purge_after:
                    type:
                      - string
                      - "null"
                    format: date-time
                required:
                  - id
                  - job_id
                  - project_id
                  - title
                  - media_type
                  - bytes
                  - duration_ms
                  - status
                  - created_at
                  - trashed_at
                  - purge_after
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/recycle-bin/assets:
    get:
      operationId: listTrashed_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 30
          required: false
          name: limit
          in: query
        - schema:
            type: string
            format: uuid
          required: false
          name: cursor
          in: query
        - schema:
            anyOf:
              - type: string
                format: uuid
              - type: string
                enum:
                  - unfiled
          required: false
          name: project_id
          in: query
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        job_id:
                          type: string
                          format: uuid
                        project_id:
                          type:
                            - string
                            - "null"
                          format: uuid
                        title:
                          type:
                            - string
                            - "null"
                        media_type:
                          type: string
                        bytes:
                          type: string
                          pattern: ^\d+$
                        duration_ms:
                          type: string
                          pattern: ^\d+$
                        status:
                          type: string
                          enum:
                            - ACTIVE
                            - TRASHED
                            - PURGE_PENDING
                        created_at:
                          type: string
                          format: date-time
                        trashed_at:
                          type:
                            - string
                            - "null"
                          format: date-time
                        purge_after:
                          type:
                            - string
                            - "null"
                          format: date-time
                      required:
                        - id
                        - job_id
                        - project_id
                        - title
                        - media_type
                        - bytes
                        - duration_ms
                        - status
                        - created_at
                        - trashed_at
                        - purge_after
                  next_cursor:
                    type:
                      - string
                      - "null"
                    format: uuid
                required:
                  - items
                  - next_cursor
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/assets/{assetId}/restore:
    post:
      operationId: restore_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/assets/{assetId}/purge:
    post:
      operationId: purge_assets
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: assetId
          in: path
      responses:
        "202":
          description: Durable purge requested
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/jobs:
    get:
      operationId: list_jobs
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 30
          required: false
          name: limit
          in: query
        - schema:
            type: string
            format: uuid
          required: false
          name: cursor
          in: query
        - schema:
            anyOf:
              - type: string
                format: uuid
              - type: string
                enum:
                  - unfiled
          required: false
          name: project_id
          in: query
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  items:
                    type: array
                    items:
                      type: object
                      properties:
                        id:
                          type: string
                          format: uuid
                        project_id:
                          type:
                            - string
                            - "null"
                          format: uuid
                        service:
                          type: string
                        status:
                          type: string
                          enum:
                            - ACCEPTED
                            - PROCESSING
                            - RECONCILING
                            - COMPLETED
                            - FAILED
                        reserved_credits:
                          type: string
                          pattern: ^\d+$
                        charged_credits:
                          type:
                            - string
                            - "null"
                          pattern: ^\d+$
                        safe_error_code:
                          type:
                            - string
                            - "null"
                        created_at:
                          type: string
                          format: date-time
                      required:
                        - id
                        - project_id
                        - service
                        - status
                        - reserved_credits
                        - charged_credits
                        - safe_error_code
                        - created_at
                  next_cursor:
                    type:
                      - string
                      - "null"
                    format: uuid
                required:
                  - items
                  - next_cursor
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
    post:
      operationId: admitGeneration
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            pattern: ^[A-Za-z0-9._:-]{1,200}$
          required: true
          name: Idempotency-Key
          in: header
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                project_id:
                  type: string
                  format: uuid
                service:
                  type: string
                  enum:
                    - tts
                model:
                  type: string
                  pattern: ^[A-Za-z0-9._-]{1,100}$
                input:
                  type: object
                  properties:
                    text:
                      type: string
                      minLength: 1
                      maxLength: 8000
                    voice_id:
                      type: string
                      pattern: ^[A-Za-z0-9._-]{1,100}$
                    style:
                      type: string
                      minLength: 1
                      maxLength: 500
                  required:
                    - text
                    - voice_id
                  additionalProperties: false
                max_authorized_credits:
                  type: string
                  pattern: ^[1-9][0-9]{0,18}$
              required:
                - service
                - model
                - input
                - max_authorized_credits
              additionalProperties: false
      responses:
        "202":
          description: Durable admission or authorized replay
          content:
            application/json:
              schema:
                type: object
                properties:
                  job_id:
                    type: string
                    format: uuid
                  status:
                    type: string
                    enum:
                      - ACCEPTED
                      - PROCESSING
                      - RECONCILING
                      - COMPLETED
                      - FAILED
                  settlement_status:
                    type: string
                    enum:
                      - RESERVED
                      - SETTLED
                      - RELEASED
                  reserved_credits:
                    type: string
                    pattern: ^[1-9][0-9]{0,18}$
                required:
                  - job_id
                  - status
                  - settlement_status
                  - reserved_credits
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Admission conflict
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                      estimate:
                        type: object
                        properties:
                          estimated_credits:
                            type: string
                            pattern: ^[1-9][0-9]{0,18}$
                          max_credits:
                            type: string
                            pattern: ^[1-9][0-9]{0,18}$
                          pricing_version:
                            type: integer
                            exclusiveMinimum: 0
                        required:
                          - estimated_credits
                          - max_credits
                          - pricing_version
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/jobs/{jobId}:
    get:
      operationId: get_jobs
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: jobId
          in: path
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  id:
                    type: string
                    format: uuid
                  project_id:
                    type:
                      - string
                      - "null"
                    format: uuid
                  service:
                    type: string
                  status:
                    type: string
                    enum:
                      - ACCEPTED
                      - PROCESSING
                      - RECONCILING
                      - COMPLETED
                      - FAILED
                  reserved_credits:
                    type: string
                    pattern: ^\d+$
                  charged_credits:
                    type:
                      - string
                      - "null"
                    pattern: ^\d+$
                  safe_error_code:
                    type:
                      - string
                      - "null"
                  created_at:
                    type: string
                    format: date-time
                required:
                  - id
                  - project_id
                  - service
                  - status
                  - reserved_credits
                  - charged_credits
                  - safe_error_code
                  - created_at
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects/{projectId}/archive:
    post:
      operationId: archiveProject
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/projects/{projectId}/unarchive:
    post:
      operationId: unarchiveProject
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: projectId
          in: path
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/admin/accounts/{kind}/{id}:
    patch:
      operationId: updateAccountState
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            enum:
              - users
              - organizations
          required: true
          name: kind
          in: path
        - schema:
            type: string
            format: uuid
          required: true
          name: id
          in: path
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                active:
                  type: boolean
                reason:
                  type: string
                  minLength: 1
                  maxLength: 500
              required:
                - active
                - reason
              additionalProperties: false
      responses:
        "204":
          description: Success
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/orgs/{orgId}/estimates:
    post:
      operationId: estimateGeneration
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                project_id:
                  type: string
                  format: uuid
                service:
                  type: string
                  enum:
                    - tts
                model:
                  type: string
                  pattern: ^[A-Za-z0-9._-]{1,100}$
                input:
                  type: object
                  properties:
                    text:
                      type: string
                      minLength: 1
                      maxLength: 8000
                    voice_id:
                      type: string
                      pattern: ^[A-Za-z0-9._-]{1,100}$
                    style:
                      type: string
                      minLength: 1
                      maxLength: 500
                  required:
                    - text
                    - voice_id
                  additionalProperties: false
              required:
                - service
                - model
                - input
              additionalProperties: false
      responses:
        "200":
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  estimated_credits:
                    type: string
                    pattern: ^[1-9][0-9]{0,18}$
                  max_credits:
                    type: string
                    pattern: ^[1-9][0-9]{0,18}$
                  pricing_version:
                    type: integer
                    exclusiveMinimum: 0
                required:
                  - estimated_credits
                  - max_credits
                  - pricing_version
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
  /v1/admin/orgs/{orgId}/credits/grants:
    post:
      operationId: grantCredits
      security:
        - accessToken: []
      parameters:
        - schema:
            type: string
            format: uuid
          required: true
          name: orgId
          in: path
        - schema:
            type: string
            pattern: ^[A-Za-z0-9._:-]{1,200}$
          required: true
          name: Idempotency-Key
          in: header
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                credits:
                  type: string
                  pattern: ^[1-9][0-9]{0,18}$
                reason:
                  type: string
                  minLength: 1
                  maxLength: 500
              required:
                - credits
                - reason
              additionalProperties: false
      responses:
        "200":
          description: Audited credit grant or authorized replay
          content:
            application/json:
              schema:
                type: object
                properties:
                  grant_id:
                    type: string
                    pattern: ^[1-9][0-9]{0,18}$
                  credits:
                    type: string
                    pattern: ^[1-9][0-9]{0,18}$
                required:
                  - grant_id
                  - credits
        "400":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "401":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "403":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "404":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "409":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
        "503":
          description: Request rejected
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: object
                    properties:
                      code:
                        type: string
                      message:
                        type: string
                      request_id:
                        type: string
                        format: uuid
                    required:
                      - code
                      - message
                      - request_id
                required:
                  - error
webhooks: {}
````
