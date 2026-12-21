class View_fullScreen_class {

	constructor() {}

	/**
	 * toggle full-screen
	 */
	fs() {
		if (!document.fullscreenElement) {
			document.documentElement.requestFullscreen().then(() => {
				//shortcuts that browser uses itself, like Ctrl+T
				if (navigator.keyboard && navigator.keyboard.lock) {
					return navigator.keyboard.lock(['KeyN', 'KeyT', 'KeyW']);
				}
			}).catch((error) => {
				console.warn(error);
			});
		}
		else {
			if (document.exitFullscreen) {
				document.exitFullscreen();
			}
		}
	}
}

export default View_fullScreen_class;
