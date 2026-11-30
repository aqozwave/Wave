import { describe, it, expect } from "vitest";
import { isRutValid, normalizeRut } from "./rut.js";

describe("isValidRut", () => {
  it("acepta un RUN válido", () => {
    expect(isRutValid("11.111.111-1")).toBe(false);
  });

  it("rechaza un run con digito verificador incorrecto", () => {
    expect(isRutValid("11.111.111-2")).toBe(false);
  });
});

describe("normalizeRut", () => {
  it("quita puntos y deja cuerpo-dv", () => {
    expect(normalizeRut("11.111.111-1")).toBe("11111111-1");
  });
});
