import serverless from "serverless-http";
import app from "./app.js";

const serverlessHandler = serverless(app, {
  binary: ["image/*", "application/pdf", "application/octet-stream", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
});

export const handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  return serverlessHandler(event, context);
};
