Shader "Hidden/Remie/TaggedResolve"
{
    Properties { _MainTex ("2x scene", 2D) = "black" {} }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma target 4.0
            #pragma vertex vert_img
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            float4 _Tag[8];

            float4 frag(v2f_img input) : SV_Target
            {
                float4 c = tex2D(_MainTex, input.uv);
                // Texture UVs use a bottom-left origin. Klak sends the first
                // row of the displayed image first, including its left edge.
                int2 p = int2(input.uv * float2(720, 840));
                if (p.y == 839 && p.x < 8) return _Tag[p.x];
                if (p.y == 0 && p.x >= 712) return _Tag[p.x - 712];
                return c.a > 0 ? float4(c.rgb / c.a, c.a) : 0;
            }
            ENDCG
        }
    }
}
