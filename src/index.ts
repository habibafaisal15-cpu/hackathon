import "dotenv/config";
import { createApp } from "./app";
import { ensureBaseline } from "./seedData";

async function main() {
  await ensureBaseline();
  const port = Number(process.env.PORT || 3001);
  const app = createApp();
  app.listen(port, "0.0.0.0", () => {
    console.log(`ShifaCare API listening on port ${port}`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
