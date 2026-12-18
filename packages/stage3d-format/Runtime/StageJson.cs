using System;
using System.IO;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace RiggingLab.Stage3D.Format
{
    public static class StageJson
    {
        // JsonTextReader accepts JavaScript extensions (comments, single quotes,
        // octal numbers, trailing commas). Restrict tokens to JSON before parsing.
        static readonly Regex JsonToken = new Regex(
            @"\G(?:[ \r\n\t]+|[{}\[\]:]|,(?![ \r\n\t]*[}\]])|true|false|null|" +
            @"""(?>[^""\\\x00-\x1f]+|\\(?:[""\\/bfnrt]|u[0-9A-Fa-f]{4}))*""|" +
            @"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?=[ \r\n\t,}\]]|\z))");

        public static JObject ReadObject(string text)
        {
            if (string.IsNullOrEmpty(text)) throw new InvalidDataException("Empty manifest");
            if (text[0] == '\uFEFF') throw new InvalidDataException("Unexpected UTF-8 BOM");
            for (int offset = 0; offset < text.Length;)
            {
                var token = JsonToken.Match(text, offset);
                if (!token.Success) throw new InvalidDataException($"Invalid JSON token at offset {offset}");
                offset += token.Length;
            }

            try
            {
                using var input = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None };
                var root = JObject.Load(input, new JsonLoadSettings {
                    DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error
                });
                if (input.Read()) throw new InvalidDataException("Unexpected data after manifest");
                return root;
            }
            catch (Exception e) when (e is JsonException || e is OverflowException || e is FormatException)
            {
                throw new InvalidDataException("Invalid manifest JSON: " + e.Message, e);
            }
        }
    }
}
