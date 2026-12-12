/*
 * Models used by AI features, see ai.js.
 *
 * url: address of ONNX file. To host a model yourself, put the file on your server and change url here, or at run time
 *      in window.AppConfig.ai_models (relative address is resolved from the page).
 * size, sha256: file is used only if both match, so content of external file can not change later.
 * host: shown to user, who is asked before the first download. Null if file is part of the app, then nothing is asked.
 */
export default {
	//IS-Net, general use (https://github.com/xuebinqin/DIS, Apache-2.0), ONNX version by IMG.LY (MIT), 8 bit weights.
	//Input: RGB 1024 x 1024, (value - 128) / 256. Output: probability of subject, 0-1.
	background: {
		url: 'https://huggingface.co/xrds/isnet-general-onnx-int8/resolve/71eff2372ec9c8edbc6ca637ded591423d23b65a/onnx/model_quantized.onnx',
		size: 44229662,
		sha256: '3b21a6706dc8d6e4ba9f5b31ebc6940f6c785b58862e27bb25daa9dd4424b87f',
		host: 'huggingface.co',
		output: 'output',
		input_size: 1024,
	},

	//Real-ESRGAN general x4v3 (https://github.com/xinntao/Real-ESRGAN, BSD-3-Clause, see models/LICENSE-realesr.txt),
	//16 bit weights. Input: RGB 0-1 of any size. Output: 4 times bigger.
	upscale: {
		url: new URL('./models/realesr-general-x4v3.onnx', import.meta.url).href,
		size: 2452487,
		sha256: '2320f29a244ab02758a81283d627d9d86f4f7621da18f3ff51f48ceff4856a8a',
		host: null,
		output: 'output',
		scale: 4,
	},
};
