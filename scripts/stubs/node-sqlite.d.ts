// This Mac worker uses Node 24. The web project uses the Node 20 type declarations.
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      get(...values: (string | number)[]): Record<string, unknown> | undefined;
      run(...values: (string | number)[]): { changes: number | bigint };
    };
    close(): void;
  }
}
