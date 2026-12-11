process.env.NEXT_PUBLIC_AUTH_MODE = "cognito";

const { checkMode } = await import("./mode-checks");
await checkMode("cognito");

export {};
