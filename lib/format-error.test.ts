jest.mock("query-string", () => ({}));
import { formatError } from "./utils";

it("shows deliberate Arabic messages instead of a generic error", () => {
  const msg = "هذه الدفعة مرتبطة بحركات مخزون؛ أضف دفعة أو تسوية مستقلة بدلاً من تغيير تاريخها";
  expect(formatError(new Error(msg)).formError).toBe(msg);
});

it("still hides technical English errors", () => {
  expect(formatError(new Error("connect ECONNREFUSED 10.0.0.1:5432")).formError).toBe("An unexpected error occurred");
});
