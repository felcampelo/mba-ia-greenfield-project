import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportSpec } from './openapi-export';

describe('exportSpec (integration)', () => {
  let outputPath: string;
  let document: Record<string, unknown>;

  beforeAll(async () => {
    outputPath = join(tmpdir(), `openapi-test-${Date.now()}.json`);
    await exportSpec(outputPath);
    document = JSON.parse(readFileSync(outputPath, 'utf-8')) as Record<
      string,
      unknown
    >;
  }, 30_000);

  it('exports a valid OpenAPI 3.x document', () => {
    expect(document.openapi).toMatch(/^3\./);
  });

  it('sets info.title to "StreamTube API"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.title).toBe('StreamTube API');
  });

  it('sets info.version to "1.0"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.version).toBe('1.0');
  });

  it('includes access-token Bearer security scheme', () => {
    const components = document.components as Record<string, unknown>;
    const schemes = components.securitySchemes as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemes['access-token']).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });
  });

  it('includes non-empty components.schemas from DTO inference', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<string, unknown>;
    expect(Object.keys(schemas).length).toBeGreaterThan(0);
  });

  it('includes ApiErrorEnvelope schema with expected properties', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemas['ApiErrorEnvelope']).toBeDefined();
    const props = schemas['ApiErrorEnvelope'].properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty('statusCode');
    expect(props).toHaveProperty('error');
    expect(props).toHaveProperty('message');
    expect(props).toHaveProperty('code');
  });

  it('has at least one path with a 401 response referencing ApiErrorEnvelope', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const apiErrorRef = '#/components/schemas/ApiErrorEnvelope';

    const hasRef = Object.values(paths).some((methods) =>
      Object.values(methods).some((operation) => {
        const responses = operation.responses as Record<
          string,
          Record<string, unknown>
        >;
        const r401 = responses?.['401'];
        if (!r401) return false;
        const content = r401.content as Record<string, Record<string, unknown>>;
        const jsonContent = content?.['application/json'];
        const schema = jsonContent?.schema as Record<string, unknown>;
        return schema?.['$ref'] === apiErrorRef;
      }),
    );

    expect(hasRef).toBe(true);
  });

  it('protected auth endpoints include access-token security requirement', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const protectedPaths = [
      { path: '/auth/logout', method: 'post' },
      { path: '/auth/me', method: 'get' },
    ];

    for (const { path, method } of protectedPaths) {
      const operation = paths[path]?.[method];
      expect(operation).toBeDefined();
      const security = operation?.security as Array<Record<string, unknown>>;
      expect(security).toBeDefined();
      expect(security.some((req) => 'access-token' in req)).toBe(true);
    }
  });

  it('all auth endpoints have a non-empty summary', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const authPaths = Object.entries(paths).filter(([p]) =>
      p.startsWith('/auth/'),
    );

    expect(authPaths.length).toBeGreaterThan(0);

    for (const [, methods] of authPaths) {
      for (const operation of Object.values(methods)) {
        expect(typeof operation.summary).toBe('string');
        expect((operation.summary as string).length).toBeGreaterThan(0);
      }
    }
  });

  describe('video endpoints', () => {
    // Success status first, then every error of the endpoint.
    const VIDEO_ENDPOINTS = [
      ['post', '/videos', ['201', '400', '401']],
      ['get', '/videos', ['200', '400', '401']],
      ['get', '/videos/{publicId}', ['200', '401', '404']],
      ['get', '/videos/{publicId}/stream', ['200', '401', '404', '409']],
      ['get', '/videos/{publicId}/download', ['200', '401', '404', '409']],
      ['get', '/videos/{publicId}/upload', ['200', '401', '404', '409', '410']],
      [
        'post',
        '/videos/{publicId}/upload/parts',
        ['200', '400', '401', '404', '409', '410'],
      ],
      [
        'post',
        '/videos/{publicId}/upload/complete',
        ['202', '401', '404', '409', '410', '422', '503'],
      ],
    ] as const;

    interface Spec {
      paths: Record<string, Record<string, { responses: object }>>;
      components: { schemas: Record<string, { properties: object }> };
    }

    it.each(VIDEO_ENDPOINTS)(
      'documents every response of %s %s',
      (method, path, statuses) => {
        const { paths } = document as unknown as Spec;

        expect(Object.keys(paths[path][method].responses)).toEqual(statuses);
      },
    );

    it('are up to date in the committed openapi.json', () => {
      const committed = JSON.parse(
        readFileSync('openapi.json', 'utf-8'),
      ) as Spec;

      for (const [method, path] of VIDEO_ENDPOINTS) {
        expect(committed.paths[path]?.[method].responses).toEqual(
          (document as unknown as Spec).paths[path][method].responses,
        );
      }
      // Request fields come from the Swagger plugin, which only runs in the
      // build: without it, the file is generated with empty DTOs.
      expect(
        Object.keys(committed.components.schemas.CreateVideoDto.properties),
      ).toEqual(['filename', 'content_type', 'size_bytes']);
    });
  });
});
