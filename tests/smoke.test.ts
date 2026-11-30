import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/services/db";

describe("infra", () => {
  it("memakai DB test, bukan dev.db", async () => {
    expect(process.env.DATABASE_URL).toBe("file:./test.db");
    expect((await db.user.count())).toBeGreaterThan(0);
    const req = new NextRequest("http://localhost/api/sales", { method: "GET" });
    expect(req.url).toContain("/api/sales");
  });
});
