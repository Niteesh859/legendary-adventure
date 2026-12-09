import { CfnOutput, type Stack } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";

export function configureDeploymentRole(
  stack: Stack,
  repo: string,
  stage: string,
  qualifier: string,
) {
  const provider = stack.formatArn({
    service: "iam",
    region: "",
    resource: "oidc-provider",
    resourceName: "token.actions.githubusercontent.com",
  });
  const role = new iam.Role(stack, "GitHubDeployment", {
    assumedBy: new iam.WebIdentityPrincipal(provider, {
      StringEquals: {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": `repo:${repo}:environment:${stage}`,
      },
    }),
  });
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ["sts:AssumeRole"],
      resources: ["deploy", "file-publishing"].map((kind) =>
        stack.formatArn({
          service: "iam",
          region: "",
          resource: "role",
          resourceName: `cdk-${qualifier}-${kind}-role-${stack.account}-${stack.region}`,
        }),
      ),
    }),
  );
  new CfnOutput(stack, "GitHubDeploymentRoleArn", { value: role.roleArn });
}
