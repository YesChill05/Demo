import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
const dom = await JSDOM.fromFile("行舟离线版.html", {
  runScripts: "dangerously",
  beforeParse(w) {
    w.Response = Response;
    w.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    w.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
  },
});
const doc = dom.window.document;
const wait = () => new Promise((r) => setTimeout(r, 120));
await wait();
assert.equal(doc.querySelectorAll("tbody tr").length, 7);
async function click(label) {
  [...doc.querySelectorAll("button")]
    .find((b) => b.textContent === label)
    .click();
  await wait();
}
await click("计调");
await click("比价回填");
for (const id of [1, 2, 3])
  doc.querySelector("[name=p" + id + "]").value = 2000 * id;
doc.querySelector("[name=selected]").click();
doc.querySelector('[name=selected][value="2"]').click();
await click("确认回填");
assert.match(doc.querySelector("tbody tr").textContent, /待销售跟进/);
await click("销售");
await click("跟进客户");
doc.querySelector("textarea").value = "已确认";
await click("完成跟进");
assert.match(doc.querySelector("tbody tr").textContent, /已完成/);
console.log("离线版联调通过");
dom.window.close();
