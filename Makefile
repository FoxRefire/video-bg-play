FILES := manifest.json \
         video-bg-play-content.js \
         background.js \
         domains.js \
         options.html \
         options.js \
         options.css \
         $(wildcard _locales/*/messages.json) \
         icon.svg \
         README.md

video-bg-play.zip: $(FILES) Makefile
	rm -f video-bg-play.xpi
	zip video-bg-play.xpi $(FILES)
