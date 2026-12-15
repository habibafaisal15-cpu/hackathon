import "dotenv/config";
import { createApp } from "./app";
import { ensureBaseline } from "./seedData";

async function main() {
  await ensureBaseline();
  const port = Number(process.env.PORT || 3001);
  const app = createApp();
  app.listen(port, () => {
    console.log(`ShifaCare API listening on http://localhost:${port}`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
