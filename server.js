import "dotenv/config";
import app from "./api/app.js";

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Facebook Publisher running at http://localhost:${port}`);
});
