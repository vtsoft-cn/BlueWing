package easyconnect

import (
	"errors"
	"strings"

	"github.com/beevik/etree"
	"github.com/mythologyli/zju-connect/log"
)

func (c *Client) parseLineListFromConfig(config string) error {
	log.DebugPrintf("Config: %s", config)

	log.Println("Parsing line list from config...")

	doc := etree.NewDocument()

	err := doc.ReadFromString(config)
	if err != nil {
		return err
	}

	element := doc.SelectElement("Conf").SelectElement("Mline")
	if element == nil {
		return errors.New("no Mline element found")
	}

	if element.SelectAttr("enable") == nil && element.SelectAttr("enable").Value != "1" {
		return errors.New("server disable Mline")
	}

	if element.SelectAttr("list") == nil {
		return errors.New("no list attribute found")
	}

	lineListStr := element.SelectAttr("list").Value
	if lineListStr == "" {
		return errors.New("empty line list")
	}

	lineList := strings.Split(lineListStr, ";")

	for _, line := range lineList {
		if line != "" {
			c.lineList = append(c.lineList, line)
		}
	}

	if len(c.lineList) == 0 {
		return errors.New("empty line list")
	}

	return nil
}
