local A=game:GetService("AssetService")
local L={}
-- skins a surface across rings: lists of Vector3 with the same count in each. Returns an anchored MeshPart.
-- o.open: a strip facing up (ground, cloth) instead of a closed solid. o.crease: degrees before an edge is sharp
function L.Loft(name,rings,o)
	o=o or {}
	local n,v,t=#rings[1],{},{}
	for _,r in rings do assert(#r==n,"every ring needs the same point count") for _,p in r do table.insert(v,p) end end
	local function tri(a,b,c) if (v[b]-v[a]):Cross(v[c]-v[a]).Magnitude>1e-7 then table.insert(t,{a,b,c}) end end
	for k=0,#rings-2 do for i=1,o.open and n-1 or n do
		local j=i%n+1
		local a,b,c,d=k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i
		tri(a,b,c) tri(a,c,d)
	end end
	if not o.open then for _,k in {0,#rings-1} do
		local s=Vector3.zero for i=1,n do s+=v[k*n+i] end
		table.insert(v,s/n) local c=#v
		for i=1,n do local a,b=k*n+i,k*n+i%n+1 if k==0 then tri(c,b,a) else tri(c,a,b) end end
	end end
	local way=0
	for _,f in t do local a,b,c=v[f[1]],v[f[2]],v[f[3]] way+=o.open and (b-a):Cross(c-a).Y or a:Dot(b:Cross(c)) end
	local lo,hi=v[1],v[1] for _,p in v do lo=lo:Min(p) hi=hi:Max(p) end
	local mid=(lo+hi)/2
	local m,id,at,fn=A:CreateEditableMesh(),{},{},{}
	local key={} for i,p in v do local s=`{math.round(p.X*1e4)},{math.round(p.Y*1e4)},{math.round(p.Z*1e4)}` key[i]=s id[s]=id[s] or m:AddVertex(p-mid) at[s]=at[s] or {} end
	for i,f in t do
		if way<0 then f[2],f[3]=f[3],f[2] end
		fn[i]=(v[f[2]]-v[f[1]]):Cross(v[f[3]]-v[f[1]])
		for _,c in f do table.insert(at[key[c]],i) end
	end
	local limit=math.cos(math.rad(o.crease or 40))
	for i,f in t do
		local face,ns=m:AddTriangle(id[key[f[1]]],id[key[f[2]]],id[key[f[3]]]),{}
		for _,c in f do
			local s=Vector3.zero
			for _,j in at[key[c]] do if fn[j].Unit:Dot(fn[i].Unit)>=limit then s+=fn[j] end end
			table.insert(ns,m:AddNormal(s.Unit))
		end
		m:SetFaceNormals(face,ns)
	end
	local p=A:CreateMeshPartAsync(Content.fromObject(m))
	p.Name=name p.Anchored=true p.CFrame=CFrame.new(mid) p:SetAttribute("GizmoMesh",name)
	return p
end
-- ring of points around a centre; x and y are the two half widths, cf.LookVector is the direction of travel
function L.Ring(cf,x,y,n) local r={} for i=1,n or 24 do local a=i/(n or 24)*math.pi*2 table.insert(r,(cf*CFrame.new(math.cos(a)*x,math.sin(a)*y,0)).Position) end return r end
-- spins an outline {{radius,height},...} around Y
function L.Lathe(name,outline,n) local r={} for _,p in outline do table.insert(r,L.Ring(CFrame.new(0,p[2],0)*CFrame.Angles(math.pi/2,0,0),p[1],p[1],n)) end return L.Loft(name,r) end
-- curve through points, with steps segments between each pair
function L.Smooth(points,steps) steps=steps or 4 local r={points[1]} for i=1,#points-1 do
	local a,b,c,d=points[math.max(i-1,1)],points[i],points[i+1],points[math.min(i+2,#points)]
	for k=1,steps do local t=k/steps table.insert(r,(b*2+(c-a)*t+(a*2-b*5+c*4-d)*t^2+(b*3-a-c*3+d)*t^3)/2) end end return r end
-- round tube along points; radius is a number or a function of 0..1
function L.Tube(name,points,radius,n) points=L.Smooth(points) local r,x={},nil for i,p in points do
	local d=(points[math.min(i+1,#points)]-points[math.max(i-1,1)]).Unit x=x or d:Cross(math.abs(d.Y)>.9 and Vector3.xAxis or Vector3.yAxis) x=(x-d*x:Dot(d)).Unit -- carried along so rings never flip
	local w=type(radius)=="function" and radius((i-1)/(#points-1)) or radius table.insert(r,L.Ring(CFrame.fromMatrix(p,x,x:Cross(d),-d),w,w,n or 12)) end return L.Loft(name,r) end
return L
