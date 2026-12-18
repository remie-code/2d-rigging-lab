Shader "Stage3D/StraightAlpha"
{
    Properties { _MainTex ("2x scene", 2D) = "black" {} }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex;

            float4 frag(v2f_img input) : SV_Target
            {
                // 2x bilinear resolve over transparent black gives linear premultiplied RGB.
                float4 c = tex2D(_MainTex, input.uv);
                return c.a > 0 ? float4(c.rgb / c.a, c.a) : 0;
            }
            ENDCG
        }
    }
}
