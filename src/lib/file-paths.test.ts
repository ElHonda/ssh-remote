import { describe, expect, it } from "vitest";
import { isWindowsPath, localJoin, localParent, pathOps } from "./file-paths";

describe("caminhos locais", () => {
  it("reconhece Windows", () => {
    expect(isWindowsPath("C:\\Users\\ana")).toBe(true);
    expect(isWindowsPath("D:")).toBe(true);
    expect(isWindowsPath("/home/ana")).toBe(false);
  });
  it("pasta acima no Windows termina na lista de unidades", () => {
    expect(localParent("C:\\Users\\ana")).toBe("C:\\Users");
    expect(localParent("C:\\Users")).toBe("C:\\");
    expect(localParent("C:\\")).toBe("");
    expect(localParent("")).toBe("");
  });
  it("pasta acima no Linux", () => {
    expect(localParent("/home/ana")).toBe("/home");
    expect(localParent("/")).toBe("/");
  });
  it("juntar", () => {
    expect(localJoin("C:\\Users", "ana")).toBe("C:\\Users\\ana");
    expect(localJoin("C:\\", "x")).toBe("C:\\x");
    expect(localJoin("/home/ana", "x")).toBe("/home/ana/x");
  });
  it("trilha no Windows e no Linux", () => {
    expect(pathOps("local").crumbs("C:\\Users\\ana")).toEqual([
      { name: "Unidades", path: "" }, { name: "C:\\", path: "C:\\" }, { name: "Users", path: "C:\\Users" }, { name: "ana", path: "C:\\Users\\ana" },
    ]);
    expect(pathOps("local").crumbs("/home/ana").map((c) => c.path)).toEqual(["/", "/home", "/home/ana"]);
  });
  it("o servidor sempre usa /", () => {
    expect(pathOps("remote").parent("/a/b")).toBe("/a");
    expect(pathOps("remote").isTop("/")).toBe(true);
    expect(pathOps("local").isTop("")).toBe(true);
  });
});
