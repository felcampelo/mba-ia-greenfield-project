/** Client that talks to the storage from inside the Docker network. */
export const INTERNAL_S3_CLIENT = Symbol('INTERNAL_S3_CLIENT');

/** Client used only to sign URLs with the address clients can reach. */
export const PUBLIC_S3_CLIENT = Symbol('PUBLIC_S3_CLIENT');
