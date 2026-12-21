<?php
require_once(__DIR__ . '/libs/translator.php');
$translator = new Translator();

/*
 * Strings are taken from src/js/languages/empty.json, "npm run i18n:extract" updates it from the source.
 * Translate fills only missing ("") strings, it runs extract first.
 */
set_time_limit(0);

$action = isset($_POST['action']) ? $_POST['action'] : '';

function language_name($lang) {
	if (class_exists('Locale'))
		return ucfirst(Locale::getDisplayLanguage($lang, 'en'));
	return '';
}
?>
<!DOCTYPE html>
<html lang="en-US">
<head>
	<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Translator</title>
	<style>
		* { box-sizing: border-box; }
		body { margin: 0; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1f2328; background: #f6f7f9; }
		main { max-width: 900px; margin: 0 auto; padding: 24px 16px 48px; }
		header { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
		h1 { font-size: 20px; margin: 0; }
		h1 a { color: inherit; text-decoration: none; }
		h2 { font-size: 15px; margin: 0 0 12px; }
		.muted { color: #6b7280; }
		.card { background: #fff; border: 1px solid #e3e5e8; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
		.toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
		.toolbar .muted { margin-left: auto; font-size: 13px; }
		button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #d0d4d9; background: #fff; color: inherit; cursor: pointer; }
		button:hover { background: #f0f2f4; }
		button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
		button.primary:hover { background: #1d4ed8; }
		button.small { padding: 2px 10px; font-size: 13px; }
		button:disabled { opacity: .5; cursor: default; }
		.console { margin: 0 0 12px; padding: 12px; background: #1f2328; color: #e6e8eb; border-radius: 6px; font: 12px/1.45 Consolas, monospace; max-height: 360px; overflow: auto; white-space: pre-wrap; }
		.log-line { padding: 3px 0; }
		.dot { display: inline-block; width: 6px; height: 6px; margin: 0 2px 1px; border-radius: 50%; background: #9ca3af; }
		.ok { color: #15803d; }
		.error { color: #b91c1c; }
		.error-box { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; }
		table { width: 100%; border-collapse: collapse; }
		th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid #eef0f2; }
		th { font-size: 12px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: .03em; }
		tr:last-child td { border-bottom: 0; }
		td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
		td.code { font-weight: 600; width: 50px; }
		.bar { height: 6px; background: #eef0f2; border-radius: 3px; overflow: hidden; min-width: 120px; }
		.bar span { display: block; height: 100%; background: #22c55e; }
		.bar.partial span { background: #f59e0b; }
		#busy { display: none; }
		form.busy #busy { display: inline; }
	</style>
</head>
<body>
<main>
	<form action="" method="post" id="form">
		<header>
			<h1><a href="">Translator</a></h1>
			<span class="muted">Strings from <code>src/js/languages/empty.json</code>, translated with Google Translate.</span>
		</header>

		<div class="card toolbar">
			<button type="submit" name="action" value="extract" title="npm run i18n:extract">Extract strings</button>
			<button type="submit" name="action" value="translate:all" class="primary">Translate all missing</button>
			<span class="muted"><span id="busy">Working, please wait... </span></span>
		</div>

		<?php
		if ($action != '') {
			echo '<div class="card">';
			try {
				if ($action == 'extract') {
					echo '<h2>Extract strings</h2>';
					//updates empty.json and adds missing strings to languages, prints status
					$translator->extract();
				}
				else if (strpos($action, 'translate:') === 0) {
					$target = substr($action, strlen('translate:'));
					echo '<h2>Translate ' . htmlspecialchars($target == 'all' ? 'all languages' : $target) . '</h2>';
					$translator->extract();
					$translator->auto_translate($target);
				}
			}
			catch (Exception $exc) {
				echo '<div class="error-box">' . htmlspecialchars($exc->getMessage()) . '</div>';
			}
			echo '</div>';
		}

		//status
		try {
			$translator->load_strings();
			$status = $translator->get_status();
			$total = count($translator->strings);
			?>
			<div class="card">
				<h2>Languages <span class="muted">· <?php echo $total; ?> strings</span></h2>
				<table>
					<tr><th>Code</th><th>Language</th><th>Progress</th><th class="num">Translated</th><th class="num">Missing</th><th></th></tr>
					<?php foreach ($status as $lang => $row) {
						$percent = $total > 0 ? floor($row['done'] / $total * 1000) / 10 : 0;
						?>
						<tr>
							<td class="code"><?php echo $lang; ?></td>
							<td><?php echo htmlspecialchars(language_name($lang)); ?></td>
							<td><div class="bar<?php echo $row['missing'] > 0 ? ' partial' : ''; ?>"><span style="width: <?php echo $percent; ?>%"></span></div></td>
							<td class="num"><?php echo $row['done']; ?> <span class="muted">(<?php echo $percent; ?>%)</span></td>
							<td class="num<?php echo $row['missing'] > 0 ? ' error' : ' muted'; ?>"><?php echo $row['missing']; ?></td>
							<td class="num"><button type="submit" name="action" value="translate:<?php echo $lang; ?>" class="small">Translate</button></td>
						</tr>
					<?php } ?>
				</table>
				<p class="muted" style="margin: 12px 0 0;">Counts are from the language files, run <b>Extract strings</b> to find new strings in the source.</p>
			</div>
			<?php
		}
		catch (Exception $exc) {
			echo '<div class="card"><div class="error-box">' . htmlspecialchars($exc->getMessage()) . '</div></div>';
		}
		?>
	</form>
</main>
<script>
	//one action at a time, translation can take minutes
	document.getElementById('form').addEventListener('submit', function (e) {
		var form = this;
		setTimeout(function () {
			form.classList.add('busy');
			form.querySelectorAll('button').forEach(function (button) { button.disabled = true; });
		}, 0);
	});
</script>
</body>
</html>
