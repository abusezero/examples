import express from "express";
import { evaluateDiscountJob } from "./jobs/evaluate-discount.js";
import { reportOutcomesJob } from "./jobs/report-outcomes.js";
import { checkoutRoutes } from "./routes/checkout.js";
import { evaluateFirstRoutes } from "./routes/evaluate-first.js";
import { grantFirstRoutes } from "./routes/grant-first.js";
import { registerWorker } from "./stand-ins.js";

const app = express();

// Match this to your own proxy chain, so req.ip is the visitor's address and never
// a header the visitor could set.
app.set("trust proxy", 1);

app.use(express.json());
app.use(express.static("public", { index: "checkout.html" }));
app.use("/api", evaluateFirstRoutes, grantFirstRoutes, checkoutRoutes);

registerWorker("evaluate-discount", evaluateDiscountJob);
registerWorker("report-outcomes", reportOutcomesJob);

app.listen(3000);
