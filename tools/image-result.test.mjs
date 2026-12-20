import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source = readFileSync(new URL("../src/js/libs/image-result.js", import.meta.url));
const {imageResultUrl, downloadResult} = await import("data:text/javascript;base64," + source.toString("base64"));
const job = output => ({status:"completed", output});
test("completed Dojo and Router images", () => {
    const link = "https://cdn.pixeldojo.ai/test.png?a=1";
    assert.equal(imageResultUrl(job({images:[link]})).href, link);
    assert.equal(imageResultUrl(job("/media/image.png")).href, "https://pixelrouter.ai/media/image.png");
});
test("reject unrelated files, incomplete results, video and unknown origins", () => {
    for (const data of [null, {}, {status:"queued"}, {...job("/media/x"),type:"video"},
        job("https://test.invalid/"), job("https://pixeldojo.ai@other.test/a"), job("http://pixeldojo.ai/a"),
        job("https://pixelrouter.ai/api/a"), job({images:[]})]) assert.equal(imageResultUrl(data), null);
});
test("download without credentials, redirects or secret layer names", async t => {
    const url = imageResultUrl(job("/media/img?secret=1"));
    const mock = t.mock.method(globalThis, "fetch", async () =>
        new Response(new Uint8Array([1,2,3]), {headers:{"content-type":"image/png"}}));
    const file = await downloadResult(url);
    assert.equal(file.name, "result.png");
    assert.equal(file.size, 3);
    const options = mock.mock.calls[0].arguments[1];
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.referrerPolicy, "no-referrer");
    for (const headers of [{"content-type":"text/html"}, {"content-type":"image/png","content-length":"33554433"}]) {
        mock.mock.mockImplementation(async () => new Response("x", {headers}));
        await assert.rejects(downloadResult(url));
    }
});
