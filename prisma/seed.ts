import "dotenv/config";
import { ensureBaseline } from "../src/seedData";

ensureBaseline({ resetAppointments: true })
  .then(() => {
    console.log("Demo logins and the three seed appointments are ready.");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
