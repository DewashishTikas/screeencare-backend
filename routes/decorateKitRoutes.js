import { Router } from "express";
import { listDecorateKits, createDecorateKit } from "../controllers/decorateKitController.js";
import { validateUser } from "../middleware/validateUser.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";

const router = Router();

router.get("/", listDecorateKits);
router.post("/", validateUser, authorizeRoles("admin"), createDecorateKit);

export default router;
