/*
 * Models used by AI features, see ai.js.
 *
 * url: address of ONNX file. To host a model yourself, put the file on your server and change url here, or at run time
 *      in window.AppConfig.ai_models (relative address is resolved from the page).
 * size, sha256: file is used only if both match, so content of external file can not change later.
 * host: shown to user, who is asked before the first download (not for upscale, its file is small). Null if file is part
 *      of the app, then nothing is asked and file is not kept in cache of models.
 * decoder: second file of the same model, has own url, size, sha256 and host.
 */
export default {
	//IS-Net, general use (https://github.com/xuebinqin/DIS, Apache-2.0), ONNX version by IMG.LY (MIT), 8 bit weights.
	//Input: RGB 1024 x 1024, (value - 128) / 256. Output: probability of subject, 0-1.
	background: {
		url: 'https://huggingface.co/viliusl/minipaint-models/resolve/0c54b516aa95c0382c7302ccd11f94d0eb14b553/model_quantized.onnx',
		size: 44229662,
		sha256: '3b21a6706dc8d6e4ba9f5b31ebc6940f6c785b58862e27bb25daa9dd4424b87f',
		host: 'huggingface.co',
		output: 'output',
		input_size: 1024,
	},

	//MI-GAN 512 Places2 (https://github.com/Picsart-AI-Research/MI-GAN, MIT), ONNX with pre and post processing.
	//Input: image uint8 RGB, mask uint8 (0 = fill, 255 = known), any size. Output: uint8 RGB of same size, known pixels
	//are not changed. Model itself works on 512 x 512 area around the mask.
	inpaint: {
		url: 'https://huggingface.co/viliusl/minipaint-models/resolve/0c54b516aa95c0382c7302ccd11f94d0eb14b553/migan.onnx',
		size: 29546882,
		sha256: '593eba0b7e04730f1b61c0a3cbca68d97d8d6a7ff5c6a44a7b9d7fcd880fc5ae',
		host: 'huggingface.co',
		output: 'result',
		input_size: 512,
	},

	//MobileSAM (https://github.com/ChaoningZhang/MobileSAM, Apache-2.0), ONNX version by Comet3D (Apache-2.0).
	//Encoder, once for image: RGB 1024 x 1024 normalized, image is at top left, the rest is 0. Output: 1 x 256 x 64 x 64.
	//Decoder, for each click: output of encoder and points 1 x N x 3 (x, y, 1 = include, 0 = exclude), last is (0, 0, -1).
	//Output: 4 masks of 256 x 256 (above 0 = object), then 4 their scores. Mask 0 is for many points, others for one point.
	segment: {
		url: 'https://huggingface.co/viliusl/minipaint-models/resolve/03b6d7395d4cb507603bc806ad202fa85d399895/mobile-sam-encoder.onnx',
		size: 27982937,
		sha256: 'bee5fb7c94907c8c43677502d4511cd64c58bd9d18038e1735e45f2cf17f4792',
		host: 'huggingface.co',
		output: 'embedding',
		input_size: 1024,
		decoder: {
			url: 'https://huggingface.co/viliusl/minipaint-models/resolve/03b6d7395d4cb507603bc806ad202fa85d399895/mobile-sam-decoder.onnx',
			size: 16462477,
			sha256: '20b226be3b52997e60f321bc6f84f415aefa4ef2904dbf0d5e41973db154a6b9',
			host: 'huggingface.co',
			output: 'masks',
		},
	},

	//Real-ESRGAN general x4v3 (https://github.com/xinntao/Real-ESRGAN, BSD-3-Clause, see models/LICENSE-realesr.txt),
	//16 bit weights. Input: RGB 0-1 of any size. Output: 4 times bigger. Copy in models/ is used only by tests.
	upscale: {
		url: 'https://huggingface.co/viliusl/minipaint-models/resolve/0c54b516aa95c0382c7302ccd11f94d0eb14b553/realesr-general-x4v3.onnx',
		size: 2452487,
		sha256: '2320f29a244ab02758a81283d627d9d86f4f7621da18f3ff51f48ceff4856a8a',
		host: 'huggingface.co',
		output: 'output',
		scale: 4,
	},
};
