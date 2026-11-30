import { batchEditProblem } from "./batch-edit";

const base = { oldQty: 155, newQty: 155, oldCost: 5.25, newCost: 5.25, consumed: 4 };

it("allows raising (or lowering) the quantity of a partly used batch", () => {
  expect(batchEditProblem({ ...base, newQty: 164 })).toBeNull();
  expect(batchEditProblem({ ...base, newQty: 4 })).toBeNull();
});

it("blocks going below the used units", () => {
  expect(batchEditProblem({ ...base, newQty: 3 })).toContain("لا يمكن أن تقل كميتها عن 4");
});

it("blocks any quantity change on an exhausted batch", () => {
  expect(batchEditProblem({ ...base, oldQty: 10, newQty: 12, consumed: 10 })).toContain("نفدت هذه الدفعة");
});

it("blocks cost changes once units left, and allows anything on an unused batch", () => {
  expect(batchEditProblem({ ...base, newCost: 6 })).toContain("لا يمكن تغيير كلفتها");
  expect(batchEditProblem({ ...base, consumed: 0, newQty: 1, newCost: 9 })).toBeNull();
  expect(batchEditProblem({ ...base, newQty: 160 })).toBeNull(); // نفس الكلفة، كمية أعلى
});
