/** `cloudflare:workers` só existe no runtime: nos testes, o mínimo da classe. */
export class WorkerEntrypoint<E = unknown> {
  constructor(
    protected ctx: ExecutionContext,
    protected env: E,
  ) {}
}
