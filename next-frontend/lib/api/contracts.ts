/**
 * BFF ↔ Components contracts barrel.
 *
 * This file is the **only** module in the project authorized to import `paths`
 * from `./types.gen`. Every Route Handler and every Component consumes BFF
 * shapes via named aliases exported from here — never by indexing `paths`
 * directly elsewhere.
 *
 * Two alias forms by convention:
 *
 * 1. **Pass-through alias** — BFF returns the upstream NestJS shape as-is.
 *    The alias indexes `paths` for the route's success-content type:
 *
 *      export type Video =
 *        paths["/videos/{id}"]["get"]["responses"][200]["content"]["application/json"];
 *
 * 2. **Reshape alias** — BFF projects a subset or composed shape. The alias
 *    name is named-only (does NOT index `paths`), making reshapes greppable
 *    against the wire shape:
 *
 *      export type VideoCard = Pick<Video, "id" | "title" | "thumbnailUrl">;
 *
 * Feature SIs append aliases here as endpoints are wired through the BFF.
 * The barrel starts empty by design.
 */
import type { paths } from "./types.gen";

// ─── Auth ─────────────────────────────────────────────────────────────────────

// Request bodies (fields are empty in the current openapi.json — will expand as the upstream spec grows)
export type RegisterDto =
  paths["/auth/register"]["post"]["requestBody"]["content"]["application/json"];

export type LoginDto =
  paths["/auth/login"]["post"]["requestBody"]["content"]["application/json"];

export type ForgotPasswordDto =
  paths["/auth/forgot-password"]["post"]["requestBody"]["content"]["application/json"];

export type RefreshTokenDto =
  paths["/auth/refresh"]["post"]["requestBody"]["content"]["application/json"];

// Upstream success response bodies
export type RegisterResponse =
  paths["/auth/register"]["post"]["responses"][201]["content"]["application/json"];

// LoginTokenPair: upstream 200 body — BFF reads it to seal into the iron-session cookie;
// tokens never cross to the browser (per phase-02-auth-frontend/TD-02).
export type LoginTokenPair =
  paths["/auth/login"]["post"]["responses"][200]["content"]["application/json"];

export type RefreshTokenPair =
  paths["/auth/refresh"]["post"]["responses"][200]["content"]["application/json"];

// Shared error envelope (all auth 4xx responses)
export type ApiErrorEnvelope =
  paths["/auth/register"]["post"]["responses"][400]["content"]["application/json"];

// ─── Videos ───────────────────────────────────────────────────────────────────

/**
 * The upload operations declare inline response schemas without `required`, so
 * the generator marks every field as optional although the API always sends them.
 */
type AlwaysPresent<T> = T extends (infer Item)[]
  ? AlwaysPresent<Item>[]
  : T extends object
    ? { [Key in keyof T]-?: AlwaysPresent<Exclude<T[Key], undefined>> }
    : T;

export type Video =
  paths["/videos/{publicId}"]["get"]["responses"][200]["content"]["application/json"];

export type VideoList =
  paths["/videos"]["get"]["responses"][200]["content"]["application/json"];

export type VideoUrl =
  paths["/videos/{publicId}/stream"]["get"]["responses"][200]["content"]["application/json"];

export type CreateVideoDto =
  paths["/videos"]["post"]["requestBody"]["content"]["application/json"];

export type SignUploadPartsDto =
  paths["/videos/{publicId}/upload/parts"]["post"]["requestBody"]["content"]["application/json"];

export type StartedUpload = AlwaysPresent<
  paths["/videos"]["post"]["responses"][201]["content"]["application/json"]
>;

export type UploadProgress = AlwaysPresent<
  paths["/videos/{publicId}/upload"]["get"]["responses"][200]["content"]["application/json"]
>;

export type SignedParts = AlwaysPresent<
  paths["/videos/{publicId}/upload/parts"]["post"]["responses"][200]["content"]["application/json"]
>;

export type CompletedUpload = AlwaysPresent<
  paths["/videos/{publicId}/upload/complete"]["post"]["responses"][202]["content"]["application/json"]
>;
