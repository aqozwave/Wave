import { describe, it, expect } from "vitest";
import {
  daysUntilExpiry,
  resolveAssignmentStatus,
} from "./crewCourseStatus.js";

describe("daysUntilExpiry", () => {
  it("cuenta los días hasta el vencimiento", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const expiresAt = new Date("2026-01-11T12:00:00.000Z");

    expect(daysUntilExpiry(expiresAt, now)).toBe(10);
  });
});

describe("resolveAssignmentStatus", () => {
  it("marca expired si la fecha ya paso", () => {
    const now = new Date("2026-01-10T12:00:00.000Z");
    const expiresAt = new Date("2026-01-08T12:00:00.000Z");

    const status = resolveAssignmentStatus(
      { completedAt: new Date("2025-06-01T12:00:00.000Z"), expiresAt },
      { warningDays: 5, now },
    );
    expect(status).toBe("expired");
  });

  it("marca expiring_soon si vence dentro de warningDays", () => {
    const now = new Date("2026-01-06T12:00:00.000Z");
    const expiresAt = new Date("2026-01-11T12:00:00.000Z"); // faltan 3 días
    const status = resolveAssignmentStatus(
      { completedAt: new Date("2025-06-01T12:00:00.000Z"), expiresAt },
      { warningDays: 5, now },
    );
    expect(status).toBe("expiring_soon");
  });

  it("marca valid si vence después de warningDays", () => {
    const now = new Date("2026-01-10T12:00:00.000Z");
    const expiresAt = new Date("2026-01-16T12:00:00.000Z"); // faltan 6 días
    const status = resolveAssignmentStatus(
      { completedAt: new Date("2025-06-01T12:00:00.000Z"), expiresAt },
      { warningDays: 5, now },
    );
    expect(status).toBe("valid");
  });

  it("se queda pending si no está completado, aunque la fecha ya pasó", () => {
    const now = new Date("2026-01-10T12:00:00.000Z");
    const expiresAt = new Date("2026-01-01T12:00:00.000Z"); // hace 9 días

    const status = resolveAssignmentStatus(
      { completedAt: null, expiresAt, status: "pending" },
      { warningDays: 5, now },
    );

    expect(status).toBe("pending");
  });
});
