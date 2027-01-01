.PHONY: all chrome firefox watch

all:
	python3 build.py

chrome:
	python3 build.py --browsers chrome

firefox:
	python3 build.py --browsers firefox

watch:
	python3 build.py --watch
