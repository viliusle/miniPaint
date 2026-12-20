// PixelDojo returns output.images. PixelRouter returns a URL in output.
export function imageResultUrl(job) {
	if (job?.status !== "completed" || (job.type && job.type !== "image")) return null;
	const output = job.output;
	const raw = typeof output === "string" ? output :
		Array.isArray(output?.images) && output.images[0];
	if (typeof raw !== "string" || !/^(https:\/\/|\/media\/)/.test(raw)) return null;
	let url;
	try {
		url = new URL(raw, "https://pixelrouter.ai");
	} catch {
		return null;
	}
	const hosts = ["pixelrouter.ai", "pixeldojo.ai", "cdn.pixeldojo.ai", "temp.pixeldojo.ai"];
	if (!hosts.includes(url.host) || url.username || url.password || url.hash ||
		/^\/(?:$|api\/|v1\/|dashboard)/.test(url.pathname)) return null;
	return url;
}

// Turn the download into an ordinary local image. Don't store a signed URL in a layer.
export async function downloadResult(url) {
	const response = await fetch(url, {
		credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
		signal: AbortSignal.timeout(20000)
	});
	const type = response.headers.get("content-type")?.split(";")[0];
	const limit = 32 * 1024 * 1024;
	if (!response.ok || !["image/png", "image/jpeg", "image/webp"].includes(type) ||
		Number(response.headers.get("content-length")) > limit) {
		throw new Error("Unsupported image response");
	}
	const reader = response.body.getReader();
	const chunks = [];
	let size = 0;
	while (true) {
		const {done, value} = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel();
			throw new Error("Image too large");
		}
		chunks.push(value);
	}
	if (!size) throw new Error("Empty image");
	return new File(chunks, "result." + type.split("/")[1], {type});
}
