<?php

//strings are found in the source by "npm run i18n:extract" (tools/i18n/i18n.mjs), languages are the files in $LANG_DIR

$ROOT_DIR = __DIR__ . '/../../';
$LANG_DIR = __DIR__ . '/../../src/js/languages/';

//not translated automatically: only texts that differ from English are filled, by hand
$MANUAL_LANGUAGES = ['en-gb'];
