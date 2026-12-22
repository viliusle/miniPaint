<?php

require_once(__DIR__ . '/../config.php');
require_once(__DIR__ . '/GoogleTranslate.php');

use \Statickidz\GoogleTranslate;

/**
 * translates strings of src/js/languages/empty.json. Strings are found in the source by "npm run i18n:extract"
 * (tools/i18n/i18n.mjs), it also adds missing strings to every language as "".
 */
class Translator {

	//urlencoded length of one request, GoogleTranslate accepts less than 9000
	const MAX_REQUEST_LENGTH = 8000;

	public $strings = [];
	public $translations;

	/**
	 * runs npm script in project root and prints its output
	 *
	 * @param string $script e.g. "i18n:extract"
	 *
	 * @throws Exception
	 */
	public function run_npm($script) {
		global $ROOT_DIR;

		$process = proc_open('npm run ' . $script, [
			1 => ['pipe', 'w'],
			2 => ['redirect', 1],
		], $pipes, realpath($ROOT_DIR));
		if (is_resource($process) == false)
			throw new Exception('can not run: npm run ' . $script);

		$output = stream_get_contents($pipes[1]);
		fclose($pipes[1]);
		$code = proc_close($process);

		echo '<pre class="console">' . htmlspecialchars(trim($output)) . '</pre>';
		if ($code != 0)
			throw new Exception('npm run ' . $script . ' failed, exit code: ' . $code);
	}

	/**
	 * updates empty.json and language files from the source
	 *
	 * @throws Exception
	 */
	public function extract() {
		$this->run_npm('i18n:extract');
		$this->load_strings();
	}

	/**
	 * reads strings from empty.json
	 *
	 * @throws Exception
	 */
	public function load_strings() {
		global $LANG_DIR;

		$this->strings = array_keys($this->read_json($LANG_DIR . 'empty.json'));
		if (count($this->strings) == 0)
			throw new Exception('0 strings found in empty.json');
	}

	/**
	 * language codes, from files in languages folder, without $MANUAL_LANGUAGES
	 *
	 * @return string[]
	 */
	public static function get_languages() {
		global $LANG_DIR, $MANUAL_LANGUAGES;

		$languages = [];
		foreach (glob($LANG_DIR . '*.json') as $file) {
			$lang = basename($file, '.json');
			if ($lang != 'empty' && in_array($lang, $MANUAL_LANGUAGES) == false && preg_match('/^[a-z]+(-[a-z]+)?$/', $lang))
				$languages[] = $lang;
		}
		sort($languages);
		return $languages;
	}

	/**
	 * translated strings of each language
	 *
	 * @return array [lang => ['done' => int, 'missing' => int]]
	 *
	 * @throws Exception
	 */
	public function get_status() {
		global $LANG_DIR;

		$status = [];
		foreach (self::get_languages() as $lang) {
			$data = $this->read_json($LANG_DIR . $lang . '.json');
			$missing = 0;
			foreach ($this->strings as $string) {
				if (isset($data[$string]) == false || $data[$string] === '')
					$missing++;
			}
			$status[$lang] = ['done' => count($this->strings) - $missing, 'missing' => $missing];
		}
		return $status;
	}

	/**
	 * translates missing ("") strings of one or all languages automatically
	 *
	 * @param string $target "all" or language code
	 *
	 * @throws Exception
	 */
	public function auto_translate($target) {
		global $LANG_DIR;

		$languages = self::get_languages();
		if ($target != 'all') {
			if (in_array($target, $languages) == false)
				throw new Exception('unknown language: ' . $target);
			$languages = [$target];
		}

		foreach ($languages as $lang) {
			echo '<div class="log-line"><b>' . $lang . '</b> ';
			$this->flush();

			$file_path = $LANG_DIR . $lang . '.json';
			$data = $this->read_json($file_path);

			$missing = [];
			foreach ($this->strings as $string) {
				if (isset($data[$string]) == false || $data[$string] === '')
					$missing[] = $string;
			}
			if (count($missing) == 0) {
				echo '<span class="muted">nothing to translate</span></div>';
				continue;
			}

			$translated = $this->translate_strings($lang, $missing);
			foreach ($translated as $string => $value) {
				$data[$string] = $value;
			}
			$this->write_json($file_path, $data);

			$class = count($translated) == count($missing) ? 'ok' : 'error';
			echo ' <span class="' . $class . '">translated ' . count($translated) . ' / ' . count($missing) . '</span></div>';
		}
	}

	/**
	 * translates strings in requests short enough for the service
	 *
	 * @param string $lang
	 * @param string[] $strings
	 *
	 * @return array [source => translation], strings that failed are left out
	 */
	private function translate_strings($lang, $strings) {
		$result = [];
		$batch = [];
		foreach ($strings as $string) {
			if (strpos($string, "\n") !== false) {
				//lines are used as separators, translate alone
				$result += $this->translate_batch($lang, [$string]);
				continue;
			}
			if (count($batch) > 0 && $this->get_request_length(array_merge($batch, [$string])) > self::MAX_REQUEST_LENGTH) {
				$result += $this->translate_batch($lang, $batch);
				$batch = [];
			}
			$batch[] = $string;
		}
		if (count($batch) > 0)
			$result += $this->translate_batch($lang, $batch);

		return $result;
	}

	/**
	 * one request, if service merged or split lines, each string is translated alone
	 *
	 * @param string $lang
	 * @param string[] $batch
	 *
	 * @return array [source => translation]
	 */
	private function translate_batch($lang, $batch) {
		if ($this->get_request_length($batch) > self::MAX_REQUEST_LENGTH) {
			echo '<div class="error">skipped, too long: ' . htmlspecialchars(mb_substr($batch[0], 0, 60)) . '...</div>';
			return [];
		}

		try {
			$response = GoogleTranslate::translate('en', $lang, implode("\n", $batch));
		}
		catch (Exception $exc) {
			echo '<div class="error">' . htmlspecialchars($exc->getMessage()) . '</div>';
			return [];
		}
		$this->pause();

		if (count($batch) == 1) {
			$response = trim($response);
			return $response == '' ? [] : [$batch[0] => $response];
		}

		$lines = explode("\n", str_replace("\r", '', trim($response)));
		if (count($lines) != count($batch)) {
			$result = [];
			foreach ($batch as $string) {
				$result += $this->translate_batch($lang, [$string]);
			}
			return $result;
		}

		$result = [];
		foreach ($batch as $key => $string) {
			$value = trim($lines[$key]);
			if ($value != '')
				$result[$string] = $value;
		}
		echo '<span class="dot"></span>';
		$this->flush();
		return $result;
	}

	private function get_request_length($batch) {
		return strlen(urlencode(implode("\n", $batch)));
	}

	/**
	 * sleep 0.5-1s between requests
	 */
	private function pause() {
		usleep(rand(500, 1000) * 1000);
	}

	private function flush() {
		if (ob_get_level() > 0)
			ob_flush();
		flush();
	}

	/**
	 * @throws Exception
	 */
	private function read_json($file_path) {
		$content = file_get_contents($file_path);
		if ($content === false)
			throw new Exception('can not open file: ' . $file_path);
		$data = json_decode($content, true);
		if (is_array($data) == false)
			throw new Exception($file_path . ' data is not json');
		return $data;
	}

	/**
	 * same format as tools/i18n/i18n.mjs
	 *
	 * @throws Exception
	 */
	private function write_json($file_path, $data) {
		$json = json_encode((object) $data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
		if ($json === false || file_put_contents($file_path, $json) == 0)
			throw new Exception('can not write to: ' . $file_path);
	}

}
