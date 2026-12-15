// SPDX-License-Identifier: MIT
// Minimal ambient types for the `pg` package used by this driver. The package
// ships no bundled declarations and this repository does not add @types/pg as a
// dependency just for compilation.

declare module "pg" {
  export interface FieldDef {
    name: string;
    dataTypeID: number;
  }

  export interface QueryResult<R = Record<string, unknown>> {
    rows: R[];
    rowCount: number | null;
    fields: FieldDef[];
    command?: string;
  }

  export interface ClientConfig {
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    password?: string;
    options?: string;
    ssl?: unknown;
    connectionTimeoutMillis?: number;
    [key: string]: unknown;
  }

  export interface PoolConfig extends ClientConfig {
    max?: number;
    idleTimeoutMillis?: number;
  }

  export interface Client {
    connect(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<QueryResult | QueryResult[]>;
    end(): Promise<void>;
  }

  export interface PoolClient extends Client {
    release(): void;
  }

  export interface Pool {
    connect(): Promise<PoolClient>;
    query(sql: string, params?: unknown[]): Promise<QueryResult | QueryResult[]>;
    end(): Promise<void>;
  }

  export class Client implements Client {
    constructor(config?: ClientConfig);
    connect(): Promise<void>;
    query(sql: string, params?: unknown[]): Promise<QueryResult | QueryResult[]>;
    end(): Promise<void>;
  }

  export class Pool implements Pool {
    constructor(config?: PoolConfig);
    connect(): Promise<PoolClient>;
    query(sql: string, params?: unknown[]): Promise<QueryResult | QueryResult[]>;
    end(): Promise<void>;
  }
}
