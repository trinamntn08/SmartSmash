declare module 'virtual:smartsmash-flow-build' {
  export const flowBuild: {
    readonly revision: string | null;
    readonly sourceCodeSha256: string;
    readonly yoloModels: Readonly<Record<string, { readonly name: string; readonly sha256: string }>>;
    /** Installed versions from the lockfile. */
    readonly packages: { readonly decoder: string; readonly detectorRuntime: string };
  };
}
