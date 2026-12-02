import { describe, it, expect } from "vitest";
import { isStrongPassword } from "./passwordPolicy.js";

describe("isStrongPassword", () => {
  it("acepta una clave con 8+, mayusculas, minusculas, numeros", () => {
    expect(isStrongPassword("Clave123")).toBe(true);
  });

  it("rechaza si tiene menos de 8 caracteres", () => {
    expect(isStrongPassword("Abc123")).toBe(false); // 6 chars
  });

  it("rechaza si no tiene mayusculas", () => {
    expect(isStrongPassword("clave123")).toBe(false);
  });

  it("rechaza si no tiene número", () => {
    expect(isStrongPassword("Clavesin")).toBe(false);
  });
});
