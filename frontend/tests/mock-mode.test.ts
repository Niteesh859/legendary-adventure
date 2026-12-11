process.env.NEXT_PUBLIC_AUTH_MODE = "";

const { checkMode } = await import("./mode-checks");
await checkMode("mock");

export {};
